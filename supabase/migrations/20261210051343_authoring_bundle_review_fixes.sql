-- 묶음 PR 검토 반영(DB 4건 + 월 합계 집계 함수).
-- 1) 공개 요청 내용 해시: 소문자·공백 압축 정규화를 걷고 원문 그대로 + 문항 id 를 포함한다(대소문자·공백만 바꾼 변조와 문항 교체를 막는다). 대기 중 요청의 해시는 새 방식으로 다시 찍는다.
-- 2) complete_step: 마지막 단계가 done 이어도 settle_failed_job 을 부른다(앞서 소진된 실패가 있으면 작업을 마감).
-- 3) reap_stale_jobs: 작업 행을 잠근 뒤 임대·마지막 신호 조건을 다시 검사한다(잠금 전 판정 뒤에 임대가 잡힌 작업을 닫지 않는다).
-- 4) 공개 요청 직접 insert 도 UG5(지문형 세트 거부): 삽입 전 트리거.
-- 5) authoring.month_final_usd(p_from): 원장 확정 합계를 SQL 집계로(호출자 RLS 그대로, security invoker).
-- 되돌리기: supabase/rollback/<이 파일>_down.sql

-- 1) 해시
create or replace function authoring.set_content_hash(p_set uuid)
returns text language sql stable security definer set search_path = '' as $$
  select md5(coalesce(string_agg(
    q.id::text || E'\x01' || q.prompt || E'\x01' || coalesce(q.correct_choice::text, '') || E'\x01' || coalesce(q.explanation, '') || E'\x01' || coalesce(q.hint, '')
      || E'\x01' || coalesce(q.difficulty, '') || E'\x01' || coalesce(array_to_string(q.tags, ','), '') || E'\x01'
      || coalesce((select string_agg(c.ord::text || ':' || c.text || ':' || coalesce(c.explanation, ''), E'\x02' order by c.ord)
                   from catalog.choices c where c.question_id = q.id), ''),
    E'\x03' order by q.ord, q.id), ''))
  from catalog.questions q where q.set_id = p_set
$$;
update authoring.publish_requests set content_hash = authoring.set_content_hash(set_id) where status = 'pending';

-- 2) complete_step
create or replace function authoring.complete_step(p_owner uuid, p_step uuid, p_token uuid, p_status text, p_error text default null, p_log jsonb default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  jid uuid;
  cur authoring.job_steps%rowtype;
begin
  if p_owner is null then raise exception 'owner_required' using errcode = '22023'; end if;
  if p_token is null or p_status is null or p_status not in ('done', 'failed') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select s.job_id into jid from authoring.job_steps s where s.id = p_step;
  if not found then raise exception 'complete_step: 내 단계가 아닙니다' using errcode = '42501'; end if;
  perform 1 from authoring.jobs j where j.id = jid and j.owner_id = p_owner for update;
  if not found then raise exception 'complete_step: 내 단계가 아닙니다' using errcode = '42501'; end if;
  select * into cur from authoring.job_steps s where s.id = p_step;
  if cur.status <> 'running' or cur.leased_by is distinct from p_token then
    raise exception 'lease_lost' using errcode = 'P0001';
  end if;
  update authoring.job_steps set status = p_status, error = left(p_error, 500), log = case when p_log is not null and octet_length(p_log::text) > 4000 then null else p_log end,
    lease_until = null, finished_at = clock_timestamp()
  where id = p_step;
  perform authoring.settle_failed_job(jid);
end;
$$;

-- 3) reap
create or replace function authoring.reap_stale_jobs(p_owner uuid default null, p_grace_sec int default 1800)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
  cur_status text;
begin
  if p_grace_sec is null or p_grace_sec < 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  for r in
    select j.id, j.owner_id, j.status from authoring.jobs j
    where j.status in ('queued', 'running') and (p_owner is null or j.owner_id = p_owner)
      and not exists (select 1 from authoring.job_steps s where s.job_id = j.id and s.status = 'running' and s.lease_until > clock_timestamp())
      and greatest(
            coalesce(j.started_at, j.created_at),
            coalesce((select max(greatest(s.lease_until, s.started_at, s.finished_at)) from authoring.job_steps s where s.job_id = j.id), '-infinity'::timestamptz)
          ) + make_interval(secs => p_grace_sec) < clock_timestamp()
    order by j.created_at
    for update of j skip locked
  loop
    -- 잠근 뒤 재검사: 판정과 잠금 사이에 임대가 잡혔거나 신호가 생겼으면 건너뛴다
    select j.status into cur_status from authoring.jobs j where j.id = r.id;
    if cur_status is distinct from r.status then continue; end if;
    if exists (select 1 from authoring.job_steps s where s.job_id = r.id and s.status = 'running' and s.lease_until > clock_timestamp())
       or greatest(
            (select coalesce(j.started_at, j.created_at) from authoring.jobs j where j.id = r.id),
            coalesce((select max(greatest(s.lease_until, s.started_at, s.finished_at)) from authoring.job_steps s where s.job_id = r.id), '-infinity'::timestamptz)
          ) + make_interval(secs => p_grace_sec) >= clock_timestamp() then
      continue;
    end if;
    update authoring.job_steps set status = case when status = 'running' then 'failed' else 'skipped' end,
      error = 'abandoned', lease_until = null, finished_at = clock_timestamp()
    where job_id = r.id and status in ('queued', 'running');
    perform authoring.finish_job(r.owner_id, r.id, case r.status when 'running' then 'failed' else 'cancelled' end, 'abandoned');
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 4) 공개 요청 삽입 때 지문형 세트 거부(승인 함수의 재검사와 같은 조건)
create function authoring.publish_requests_reject_passage()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from catalog.questions q where q.set_id = new.set_id
             and (q.prompt ~ '^\s*>\s*\*\*\[지문' or exists (select 1 from unnest(q.tags) t where btrim(t) ~ '^#?지문'))) then
    raise exception 'passage_set' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function authoring.publish_requests_reject_passage() from public, anon, authenticated;
create trigger publish_requests_reject_passage before insert on authoring.publish_requests
  for each row execute function authoring.publish_requests_reject_passage();

-- 5) 월 합계 집계(호출자 RLS: 관리자는 전체, 일반 사용자는 자기 행만)
create function authoring.month_final_usd(p_from timestamptz)
returns numeric language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(l.amount_usd), 0) from authoring.cost_ledger l where l.state = 'final' and l.created_at >= p_from
$$;
revoke all on function authoring.month_final_usd(timestamptz) from public, anon;
grant execute on function authoring.month_final_usd(timestamptz) to authenticated, service_role;
