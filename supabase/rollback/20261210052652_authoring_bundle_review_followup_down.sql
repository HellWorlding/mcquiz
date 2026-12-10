-- 롤백: authoring_bundle_review_followup — complete_step 을 p_final 없는 이전 본문(done 에서도 항상 settle)으로, 지문 트리거를 소유 확인 없는 본문으로 되돌린다.
-- 닫힌 대기 요청(반려)은 되살리지 않는다. 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f <이 파일>
drop function authoring.complete_step(uuid, uuid, uuid, text, text, jsonb, boolean);
create function authoring.complete_step(p_owner uuid, p_step uuid, p_token uuid, p_status text, p_error text default null, p_log jsonb default null)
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
revoke all on function authoring.complete_step(uuid, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function authoring.complete_step(uuid, uuid, uuid, text, text, jsonb) to service_role;

create or replace function authoring.publish_requests_reject_passage()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from catalog.questions q where q.set_id = new.set_id
             and (q.prompt ~ '^\s*>\s*\*\*\[지문' or exists (select 1 from unnest(q.tags) t where btrim(t) ~ '^#?지문'))) then
    raise exception 'passage_set' using errcode = '22023';
  end if;
  return new;
end $$;
