-- 사용자 생성 32/40: 단계 표(job_steps)·개념 표(concepts)·단계 임대 함수·끊긴 running 작업 정리.
-- 단계 임대는 사용자 세션(탭 구동, auth.uid())으로 부른다 — service role 을 쓰지 않는다. 작업 행을 for update 로 잠가 같은 작업의 단계를 한 번에 한 탭만 잡는다.
--   (사용자 간 라운드로빈은 하지 않는다: 동시 작업은 사용자당 1개(admit_job)라 작업 잠금이 곧 사용자 단위 잠금이다.)
-- 단계 키: unique nulls not distinct (job_id, kind, concept_id). 개념 없는 단계는 작업당 kind 별 하나(AU31). 같은 단계가 다시 돌아도 job_items (job_id, slot) unique 로 초안은 1벌(UG33).
-- 끊긴 작업 정리: reap_stale_jobs(service_role, cron) · reap_my_stale_jobs(소유자 세션). 모든 단계 임대가 만료됐고 마지막 신호 뒤 30분이 지난 running 작업은 failed('abandoned'),
--   시작 안 한 queued 작업도 같은 기준으로 cancelled('abandoned') 로 마감한다. 마감은 기존 finish_job 이 한다: 원장은 insert-only 그대로(행을 넣지 않음), final_usd = 확정 행 합계, reserved_usd = 0.
--   30분 안에는 사용자가 "이어서" 로 다시 와서 단계를 이어 갈 수 있다.
-- 호출 순서: use case 는 admit_job 앞에서 reap_my_stale_jobs() 를 따로 부른다(admit_job 안에서 부르면 뒤 예외(daily_cap 등)로 정리가 되돌려진다). admit_job 은 바뀌지 않았다.
-- 단계 재시도 상한 3회(attempt). 상한을 넘긴 만료 단계는 failed('max_attempts'), 실패 단계 재큐(requeue_step)는 상한 안에서만 된다.

create table authoring.concepts (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references authoring.jobs(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  heading_paths jsonb not null default '[]' check (jsonb_typeof(heading_paths) = 'array' and jsonb_array_length(heading_paths) <= 50 and octet_length(heading_paths::text) <= 20000),
  chunk_ids uuid[] not null default '{}' check (cardinality(chunk_ids) <= 200),
  weight numeric(8,4) not null default 1 check (weight >= 0 and weight <> 'NaN'::numeric),
  target_count int not null default 0 check (target_count >= 0),
  difficulty_slots jsonb not null default '{}' check (octet_length(difficulty_slots::text) <= 2000),
  unit_id uuid references catalog.units(id) on delete set null,
  excluded boolean not null default false,
  created_at timestamptz not null default now(),
  unique (job_id, title)
);
comment on table authoring.concepts is '업로드 생성의 개념 한 개(제목 경로·근거 조각 id·배분 목표). 같은 제목은 작업당 하나';
create index concepts_unit_idx on authoring.concepts (unit_id) where unit_id is not null;

create table authoring.job_steps (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references authoring.jobs(id) on delete cascade,
  kind text not null check (kind in ('map', 'concepts', 'register', 'passage', 'generate', 'validate', 'save')),
  concept_id uuid references authoring.concepts(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'skipped')),
  attempt int not null default 0 check (attempt between 0 and 3),
  lease_until timestamptz,
  leased_by uuid, -- 임대 토큰: 단계를 끝낼 때 같은 토큰이어야 한다(만료 뒤 다른 탭이 다시 잡았으면 거부)
  not_before timestamptz not null default now(),
  error text,
  log jsonb check (log is null or octet_length(log::text) <= 4000),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint job_steps_key unique nulls not distinct (job_id, kind, concept_id)
);
comment on table authoring.job_steps is '작업의 단계 한 개. 임대(lease_until·leased_by)로 한 번에 한 실행기만 처리한다';
create index job_steps_pick_idx on authoring.job_steps (job_id, created_at, id) where status in ('queued', 'running');
create index job_steps_concept_idx on authoring.job_steps (concept_id) where concept_id is not null;

alter table authoring.concepts enable row level security;
alter table authoring.job_steps enable row level security;
create policy "concepts: read own" on authoring.concepts
  for select to authenticated
  using (job_id in (select j.id from authoring.jobs j where j.owner_id = (select auth.uid())));
create policy "job_steps: read own" on authoring.job_steps
  for select to authenticated
  using (job_id in (select j.id from authoring.jobs j where j.owner_id = (select auth.uid())));
revoke all on authoring.concepts, authoring.job_steps from anon, authenticated;
grant select on authoring.concepts, authoring.job_steps to authenticated;
grant all on authoring.concepts, authoring.job_steps to service_role;

-- ---------------------------------------------------------------
-- 단계 만들기·개념 넣기 (소유자 세션, 멱등)
-- ---------------------------------------------------------------
create function authoring.add_concept(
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

create function authoring.enqueue_step(p_job uuid, p_kind text, p_concept uuid default null, p_not_before timestamptz default null)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  jstatus text;
  sid uuid;
begin
  if uid is null then raise exception 'owner_required' using errcode = '22023'; end if;
  select j.status into jstatus from authoring.jobs j where j.id = p_job and j.owner_id = uid for update;
  if not found then raise exception 'enqueue_step: 내 작업이 아닙니다' using errcode = '42501'; end if;
  if jstatus not in ('queued', 'running') then raise exception 'job_finished' using errcode = 'P0001'; end if;
  if p_kind is null or p_kind not in ('map', 'concepts', 'register', 'passage', 'generate', 'validate', 'save') then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if p_concept is not null and not exists (select 1 from authoring.concepts c where c.id = p_concept and c.job_id = p_job) then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  select s.id into sid from authoring.job_steps s
  where s.job_id = p_job and s.kind = p_kind and s.concept_id is not distinct from p_concept;
  if found then return sid; end if; -- 단계 키가 이미 있으면 그 단계(멱등)
  if (select count(*) from authoring.job_steps s where s.job_id = p_job) >= 500 then
    raise exception 'too_many_steps' using errcode = 'P0001';
  end if;
  insert into authoring.job_steps (job_id, kind, concept_id, not_before)
  values (p_job, p_kind, p_concept, coalesce(p_not_before, now()))
  returning id into sid;
  return sid;
end;
$$;

-- ---------------------------------------------------------------
-- 임대 획득: 작업 행 잠금 → 살아 있는 임대가 있으면 busy → 대기 단계 또는 임대 만료된 running 단계 하나를 잡는다
-- ---------------------------------------------------------------
create function authoring.acquire_step(p_job uuid, p_step uuid default null, p_lease_sec int default 90)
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

-- 단계 마감: 임대 토큰이 맞아야 한다(만료 뒤 다른 탭이 다시 잡았으면 lease_lost)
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

-- ---------------------------------------------------------------
-- 실패 단계 재큐(소유자): 시도 상한(3) 안에서만
-- ---------------------------------------------------------------
create function authoring.requeue_step(p_step uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  jid uuid;
  jstatus text;
  cur authoring.job_steps%rowtype;
begin
  if uid is null then raise exception 'owner_required' using errcode = '22023'; end if;
  select s.job_id into jid from authoring.job_steps s where s.id = p_step;
  if not found then raise exception 'requeue_step: 내 단계가 아닙니다' using errcode = '42501'; end if;
  select j.status into jstatus from authoring.jobs j where j.id = jid and j.owner_id = uid for update;
  if not found then raise exception 'requeue_step: 내 단계가 아닙니다' using errcode = '42501'; end if;
  if jstatus not in ('queued', 'running') then raise exception 'job_finished' using errcode = 'P0001'; end if;
  select * into cur from authoring.job_steps s where s.id = p_step;
  if cur.status <> 'failed' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  if cur.attempt >= 3 then raise exception 'max_attempts' using errcode = 'P0001'; end if;
  update authoring.job_steps set status = 'queued', error = null, lease_until = null, leased_by = null, finished_at = null,
    not_before = clock_timestamp()
  where id = p_step;
end;
$$;

-- ---------------------------------------------------------------
-- 끊긴 작업 정리. 대상: (running 또는 queued) 이면서 살아 있는 단계 임대가 없고, 마지막 신호 뒤 grace(기본 30분)가 지난 작업.
-- 마지막 신호 = max(작업 생성·시작, 단계 임대 만료·시작·종료). running → failed, queued(시작 안 함) → cancelled, 오류 코드 'abandoned'.
-- 마감은 finish_job 이 한다(원장 insert-only 유지, final_usd 확정, reserved_usd 0). p_owner 가 null 이면 모든 사용자(cron).
-- ---------------------------------------------------------------
create function authoring.reap_stale_jobs(p_owner uuid default null, p_grace_sec int default 1800)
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

-- 소유자 세션용: 내 끊긴 작업만 정리한다. use case 는 admit_job 앞에서 따로 부른다
create function authoring.reap_my_stale_jobs() returns int
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'owner_required' using errcode = '22023'; end if;
  return authoring.reap_stale_jobs(uid, 1800);
end;
$$;

-- 권한: 단계 함수 4개는 로그인 사용자(소유자 확인은 함수 안), 정리 함수는 service_role 만
revoke all on function authoring.add_concept(uuid, text, jsonb, uuid[], numeric, int, jsonb, uuid) from public, anon;
revoke all on function authoring.enqueue_step(uuid, text, uuid, timestamptz) from public, anon;
revoke all on function authoring.acquire_step(uuid, uuid, int) from public, anon;
revoke all on function authoring.complete_step(uuid, uuid, text, text, jsonb) from public, anon;
revoke all on function authoring.reap_stale_jobs(uuid, int) from public, anon, authenticated;
revoke all on function authoring.requeue_step(uuid) from public, anon;
revoke all on function authoring.reap_my_stale_jobs() from public, anon;
grant execute on function authoring.add_concept(uuid, text, jsonb, uuid[], numeric, int, jsonb, uuid) to authenticated, service_role;
grant execute on function authoring.enqueue_step(uuid, text, uuid, timestamptz) to authenticated, service_role;
grant execute on function authoring.acquire_step(uuid, uuid, int) to authenticated, service_role;
grant execute on function authoring.complete_step(uuid, uuid, text, text, jsonb) to authenticated, service_role;
grant execute on function authoring.reap_stale_jobs(uuid, int) to service_role;
grant execute on function authoring.requeue_step(uuid) to authenticated, service_role;
grant execute on function authoring.reap_my_stale_jobs() to authenticated, service_role;
