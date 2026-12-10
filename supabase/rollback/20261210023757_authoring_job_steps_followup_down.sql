-- 롤백: authoring_job_steps_followup — complete_step 을 사용자 세션 시그니처로, acquire_step·add_concept 를 이전 본문으로 되돌리고 settle_failed_job·상한 제약을 지운다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f <이 파일>
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다(캡틴 실행).

drop function if exists authoring.complete_step(uuid, uuid, uuid, text, text, jsonb);
create or replace function authoring.add_concept(
  p_job uuid, p_title text, p_heading_paths jsonb, p_chunk_ids uuid[], p_weight numeric, p_target_count int,
  p_difficulty_slots jsonb, p_unit uuid default null
) returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  jstatus text;
  cid uuid;
begin
  if uid is null then raise exception 'owner_required' using errcode = '22023'; end if;
  select j.status into jstatus from authoring.jobs j where j.id = p_job and j.owner_id = uid for update;
  if not found then raise exception 'add_concept: 내 작업이 아닙니다' using errcode = '42501'; end if;
  if jstatus not in ('queued', 'running') then raise exception 'job_finished' using errcode = 'P0001'; end if;
  if p_title is null or char_length(p_title) not between 1 and 200 or p_weight is null or p_weight < 0 or p_weight = 'NaN'::numeric
     or p_target_count is null or p_target_count < 0
     or (p_heading_paths is not null and (jsonb_typeof(p_heading_paths) <> 'array' or jsonb_array_length(p_heading_paths) > 50 or octet_length(p_heading_paths::text) > 20000))
     or (p_chunk_ids is not null and cardinality(p_chunk_ids) > 200)
     or (p_difficulty_slots is not null and octet_length(p_difficulty_slots::text) > 2000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if (select count(*) from authoring.concepts c where c.job_id = p_job) >= 200
     and not exists (select 1 from authoring.concepts c where c.job_id = p_job and c.title = p_title) then
    raise exception 'too_many_concepts' using errcode = 'P0001';
  end if;
  -- 같은 제목을 다시 넣으면 이전 값을 대체한다(재실행해도 한 벌)
  insert into authoring.concepts (job_id, title, heading_paths, chunk_ids, weight, target_count, difficulty_slots, unit_id)
  values (p_job, p_title, coalesce(p_heading_paths, '[]'), coalesce(p_chunk_ids, '{}'), p_weight, p_target_count,
          coalesce(p_difficulty_slots, '{}'), p_unit)
  on conflict (job_id, title) do update set
    heading_paths = excluded.heading_paths, chunk_ids = excluded.chunk_ids, weight = excluded.weight,
    target_count = excluded.target_count, difficulty_slots = excluded.difficulty_slots, unit_id = excluded.unit_id
  returning id into cid;
  return cid;
end;
$$;

create or replace function authoring.acquire_step(p_job uuid, p_step uuid default null, p_lease_sec int default 90)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  jstatus text;
  picked authoring.job_steps%rowtype;
  token uuid := gen_random_uuid();
  until_ts timestamptz;
  stopped boolean;
begin
  if uid is null then raise exception 'owner_required' using errcode = '22023'; end if;
  if p_lease_sec is null or p_lease_sec not between 10 and 300 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  select j.status into jstatus from authoring.jobs j where j.id = p_job and j.owner_id = uid for update;
  if not found then raise exception 'acquire_step: 내 작업이 아닙니다' using errcode = '42501'; end if;
  select coalesce((select s.stop_switch from authoring.settings s limit 1), false) into stopped;
  if stopped then raise exception 'breaker' using errcode = 'P0001'; end if;
  if jstatus not in ('queued', 'running') then
    return jsonb_build_object('acquired', false, 'reason', 'job_' || jstatus);
  end if;
  if exists (select 1 from authoring.job_steps s where s.job_id = p_job and s.status = 'running' and s.lease_until > clock_timestamp()) then
    return jsonb_build_object('acquired', false, 'reason', 'busy');
  end if;
  -- 시도 3회를 다 쓴 만료 단계는 더 잡지 않고 실패로 닫는다(requeue_step 도 상한 안에서만 된다)
  update authoring.job_steps set status = 'failed', error = 'max_attempts', lease_until = null, finished_at = clock_timestamp()
  where job_id = p_job and status = 'running' and lease_until <= clock_timestamp() and attempt >= 3;
  select * into picked from authoring.job_steps s
  where s.job_id = p_job and (p_step is null or s.id = p_step)
    and ((s.status = 'queued' and s.not_before <= clock_timestamp())
      or (s.status = 'running' and s.lease_until <= clock_timestamp() and s.attempt < 3))
    and s.attempt < 3
  order by s.created_at, s.id limit 1;
  if not found then
    return jsonb_build_object('acquired', false, 'reason', 'none');
  end if;
  until_ts := clock_timestamp() + make_interval(secs => p_lease_sec);
  update authoring.job_steps set status = 'running', attempt = attempt + 1, lease_until = until_ts, leased_by = token,
    started_at = coalesce(started_at, clock_timestamp()), error = null, finished_at = null
  where id = picked.id;
  if jstatus = 'queued' then
    update authoring.jobs set status = 'running', started_at = coalesce(started_at, now()) where id = p_job;
  end if;
  return jsonb_build_object('acquired', true, 'step_id', picked.id, 'kind', picked.kind, 'concept_id', picked.concept_id,
                            'attempt', picked.attempt + 1, 'lease_until', until_ts, 'token', token);
end;
$$;

create function authoring.complete_step(p_step uuid, p_token uuid, p_status text, p_error text default null, p_log jsonb default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  jid uuid;
  cur authoring.job_steps%rowtype;
begin
  if uid is null then raise exception 'owner_required' using errcode = '22023'; end if;
  if p_token is null or p_status is null or p_status not in ('done', 'failed') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select s.job_id into jid from authoring.job_steps s where s.id = p_step;
  if not found then raise exception 'complete_step: 내 단계가 아닙니다' using errcode = '42501'; end if;
  perform 1 from authoring.jobs j where j.id = jid and j.owner_id = uid for update;
  if not found then raise exception 'complete_step: 내 단계가 아닙니다' using errcode = '42501'; end if;
  select * into cur from authoring.job_steps s where s.id = p_step;
  if cur.status <> 'running' or cur.leased_by is distinct from p_token then
    raise exception 'lease_lost' using errcode = 'P0001';
  end if;
  update authoring.job_steps set status = p_status, error = left(p_error, 500), log = case when p_log is not null and octet_length(p_log::text) > 4000 then null else p_log end,
    lease_until = null, finished_at = clock_timestamp()
  where id = p_step;
end;
$$;

revoke all on function authoring.complete_step(uuid, uuid, text, text, jsonb) from public, anon;
grant execute on function authoring.complete_step(uuid, uuid, text, text, jsonb) to authenticated, service_role;
drop function if exists authoring.settle_failed_job(uuid);
alter table authoring.concepts drop constraint if exists concepts_target_count_max, drop constraint if exists concepts_weight_max;
