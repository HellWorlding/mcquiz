-- 사용자 생성 32b: 단계 표 후속(2차 검토 4건).
-- 1) 단계 완료(complete_step)는 service_role 만 부른다 — 소유자 id 는 서버가 세션에서 확인해 p_owner 로 넘긴다(D-042). 사용자가 PostgREST 로 직접 'done' 을 찍을 수 없다.
--    (임대 획득 acquire_step 은 소유자 세션 그대로: 토큰만 받을 뿐 완료는 서버만 한다.)
-- 2) add_concept 가 chunk_ids(knowledge.chunks)·unit_id(catalog.units)가 그 작업의 과목 소속인지 읽어서 재확인한다. 과목이 없는 작업은 chunk_ids·unit_id 를 못 쓴다.
-- 3) queued·running 단계가 없고 되살릴 failed 단계(시도 남음)도 없으며 소진된 failed 가 하나 이상이면(done 유무 무관) 작업을 failed('all_steps_failed') 로 마감한다(finish_job 재사용).
-- 4) kind 목록 확정: map·concepts·register·passage·generate·validate·save(PRD 조각 34~36 의 단계와 같다. 임베딩·추출은 register 안의 일, embed 는 원장 purpose). target_count ≤ 1000, weight ≤ 1000.
-- 정리 함수 reap_stale_jobs(p_owner) 는 바뀌지 않았고, job.repo.admit 이 admit_job 앞에서 adminDb 로 부른다.

alter table authoring.concepts
  add constraint concepts_target_count_max check (target_count <= 1000),
  add constraint concepts_weight_max check (weight <= 1000);

-- done 단계가 있어도 닫는다(이미 만든 결과·초안은 남는다)
-- 호출하는 쪽이 작업 행을 for update 로 잠근 상태에서 부른다. 되살릴 단계가 없고 실패가 하나라도 있으면 작업을 failed 로 마감
create function authoring.settle_failed_job(p_job uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  oid uuid;
begin
  if exists (select 1 from authoring.job_steps s where s.job_id = p_job and (s.status in ('queued', 'running') or (s.status = 'failed' and s.attempt < 3))) then
    return;
  end if;
  if not exists (select 1 from authoring.job_steps s where s.job_id = p_job and s.status = 'failed') then return; end if;
  select j.owner_id into oid from authoring.jobs j where j.id = p_job and j.status in ('queued', 'running');
  if found then
    perform authoring.finish_job(oid, p_job, 'failed', 'all_steps_failed');
  end if;
end;
$$;
revoke all on function authoring.settle_failed_job(uuid) from public, anon, authenticated;
grant execute on function authoring.settle_failed_job(uuid) to service_role;

create or replace function authoring.add_concept(
  p_job uuid, p_title text, p_heading_paths jsonb, p_chunk_ids uuid[], p_weight numeric, p_target_count int,
  p_difficulty_slots jsonb, p_unit uuid default null
) returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  jstatus text;
  jsubject uuid;
  cid uuid;
begin
  if uid is null then raise exception 'owner_required' using errcode = '22023'; end if;
  select j.status, j.subject_id into jstatus, jsubject from authoring.jobs j where j.id = p_job and j.owner_id = uid for update;
  if not found then raise exception 'add_concept: 내 작업이 아닙니다' using errcode = '42501'; end if;
  if jstatus not in ('queued', 'running') then raise exception 'job_finished' using errcode = 'P0001'; end if;
  if p_title is null or char_length(p_title) not between 1 and 200 or p_weight is null or p_weight < 0 or p_weight > 1000 or p_weight = 'NaN'::numeric
     or p_target_count is null or p_target_count < 0 or p_target_count > 1000
     or (p_heading_paths is not null and (jsonb_typeof(p_heading_paths) <> 'array' or jsonb_array_length(p_heading_paths) > 50 or octet_length(p_heading_paths::text) > 20000))
     or (p_chunk_ids is not null and cardinality(p_chunk_ids) > 200)
     or (p_difficulty_slots is not null and octet_length(p_difficulty_slots::text) > 2000) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  -- 소속 재확인: 근거 조각·단원은 이 작업의 과목 것만(읽기 전용 조회)
  if p_chunk_ids is not null and cardinality(p_chunk_ids) > 0 then
    if jsubject is null
       or (select count(*) from knowledge.chunks k where k.id = any(p_chunk_ids) and k.subject_id = jsubject) <> (select count(distinct x) from unnest(p_chunk_ids) x) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;
  if p_unit is not null then
    if jsubject is null or not exists (select 1 from catalog.units u where u.id = p_unit and u.subject_id = jsubject) then
      raise exception 'invalid_input' using errcode = 'P0001';
    end if;
  end if;
  if (select count(*) from authoring.concepts c where c.job_id = p_job) >= 200
     and not exists (select 1 from authoring.concepts c where c.job_id = p_job and c.title = p_title) then
    raise exception 'too_many_concepts' using errcode = 'P0001';
  end if;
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

-- 임대 획득: 시도 상한을 넘긴 만료 단계를 실패로 닫은 뒤, 되살릴 단계가 없으면 작업을 failed 로 마감한다
create or replace function authoring.acquire_step(p_job uuid, p_step uuid default null, p_lease_sec int default 90)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  jstatus text;
  picked authoring.job_steps%rowtype;
  token uuid := gen_random_uuid();
  until_ts timestamptz;
  stopped boolean;
  closed int;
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
  update authoring.job_steps set status = 'failed', error = 'max_attempts', lease_until = null, finished_at = clock_timestamp()
  where job_id = p_job and status = 'running' and lease_until <= clock_timestamp() and attempt >= 3;
  get diagnostics closed = row_count;
  if closed > 0 then
    perform authoring.settle_failed_job(p_job);
    select j.status into jstatus from authoring.jobs j where j.id = p_job;
    if jstatus not in ('queued', 'running') then
      return jsonb_build_object('acquired', false, 'reason', 'job_' || jstatus);
    end if;
  end if;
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

-- 단계 마감: service_role 전용(소유자는 p_owner 로 받아 작업 소유를 확인). 임대 토큰이 맞아야 하고, 실패로 닫혀 되살릴 단계가 없으면 작업도 failed
drop function authoring.complete_step(uuid, uuid, text, text, jsonb);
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
  if p_status = 'failed' then perform authoring.settle_failed_job(jid); end if;
end;
$$;
revoke all on function authoring.complete_step(uuid, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function authoring.complete_step(uuid, uuid, uuid, text, text, jsonb) to service_role;
