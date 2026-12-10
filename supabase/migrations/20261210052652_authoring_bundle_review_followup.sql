-- 묶음 PR 검토 후속(DB 3건).
-- 1) complete_step: done 보고는 p_final = true(더 enqueue 할 단계가 없음을 호출자가 알릴 때)일 때만 settle_failed_job 을 부른다.
--    done 마다 마감하면 다음 단계를 넣기 전에 앞선 소진 실패 때문에 진행 중 작업이 all_steps_failed 로 닫힌다.
--    p_final 이 true 인 done 은 "마지막 단계가 성공해도 실패 작업이 남는" 원래 버그를 계속 막는다. failed 보고는 이전처럼 항상 마감 판정.
--    호출 계약: 오케스트레이터는 다음 단계를 모두 enqueue 한 뒤, 더 넣을 단계가 없는 마지막 done 에만 p_final => true 를 넘긴다.
-- 2) 공개 요청 지문형 거부 트리거: 소유 세트가 아니면 지문 검사 없이 통과시킨다(그 뒤 RLS WITH CHECK 가 같은 거부로 막는다). 남의 세트 지문 여부 1비트가 새지 않는다.
-- 3) 대기 요청: 이 묶음(20261210051343)의 해시 식 변경 전에 찍힌 대기 요청은 해시가 맞지 않는다.
--    publish_requests 테이블은 이 묶음에서 처음 생겨 운영에는 행이 없다(개발 DB 만 해당). 그래도 대기 요청이 있으면 해시를 다시 찍지 않고
--    '반려(재요청 필요)' 로 닫아, 요청 뒤 바뀐 세트가 승인 가능으로 굳지 않게 한다. 같은 처리를 안전망으로 이 마이그레이션에 둔다.
-- 되돌리기: supabase/rollback/<이 파일>_down.sql

-- 1)
drop function authoring.complete_step(uuid, uuid, uuid, text, text, jsonb);
create function authoring.complete_step(p_owner uuid, p_step uuid, p_token uuid, p_status text, p_error text default null, p_log jsonb default null, p_final boolean default false)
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
  if p_status = 'failed' or coalesce(p_final, false) then perform authoring.settle_failed_job(jid); end if;
end;
$$;
revoke all on function authoring.complete_step(uuid, uuid, uuid, text, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function authoring.complete_step(uuid, uuid, uuid, text, text, jsonb, boolean) to service_role;

-- 2)
create or replace function authoring.publish_requests_reject_passage()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not authoring.owns_personal_set(new.set_id) then return new; end if;
  if exists (select 1 from catalog.questions q where q.set_id = new.set_id
             and (q.prompt ~ '^\s*>\s*\*\*\[지문' or exists (select 1 from unnest(q.tags) t where btrim(t) ~ '^#?지문'))) then
    raise exception 'passage_set' using errcode = '22023';
  end if;
  return new;
end $$;

-- 3)
update authoring.publish_requests
set status = 'rejected', reviewed_at = now(), reviewed_by = null,
    reason = '검사 방식이 바뀌어 대기 요청을 닫았습니다. 세트를 확인하고 다시 요청해 주세요.'
where status = 'pending';
