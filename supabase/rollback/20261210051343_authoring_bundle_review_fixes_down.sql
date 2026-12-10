-- 롤백: authoring_bundle_review_fixes — 월 합계 함수·지문 트리거를 지우고 해시·complete_step·reap_stale_jobs 를 이전 본문으로 되돌린다.
-- 대기 요청의 해시는 이전 방식으로 다시 찍는다. 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f <이 파일>
drop function if exists authoring.month_final_usd(timestamptz);
drop trigger if exists publish_requests_reject_passage on authoring.publish_requests;
drop function if exists authoring.publish_requests_reject_passage();
create or replace function authoring.set_content_hash(p_set uuid)
returns text language sql stable security definer set search_path = '' as $$
  select md5(coalesce(string_agg(
    lower(btrim(regexp_replace(
      q.prompt || E'\x01' || coalesce(q.correct_choice::text, '') || E'\x01' || coalesce(q.explanation, '') || E'\x01' || coalesce(q.hint, '')
        || E'\x01' || coalesce(q.difficulty, '') || E'\x01' || coalesce(array_to_string(q.tags, ','), '') || E'\x01'
        || coalesce((select string_agg(c.ord::text || ':' || c.text || ':' || coalesce(c.explanation, ''), E'\x02' order by c.ord)
                     from catalog.choices c where c.question_id = q.id), ''),
      '\s+', ' ', 'g'))),
    E'\x03' order by q.ord, q.id), ''))
  from catalog.questions q where q.set_id = p_set
$$;
update authoring.publish_requests set content_hash = authoring.set_content_hash(set_id) where status = 'pending';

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
  if p_status = 'failed' then perform authoring.settle_failed_job(jid); end if;
end;
$$;

create or replace function authoring.reap_stale_jobs(p_owner uuid default null, p_grace_sec int default 1800)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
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
    update authoring.job_steps set status = case when status = 'running' then 'failed' else 'skipped' end,
      error = 'abandoned', lease_until = null, finished_at = clock_timestamp()
    where job_id = r.id and status in ('queued', 'running');
    perform authoring.finish_job(r.owner_id, r.id, case r.status when 'running' then 'failed' else 'cancelled' end, 'abandoned');
    n := n + 1;
  end loop;
  return n;
end;
$$;
