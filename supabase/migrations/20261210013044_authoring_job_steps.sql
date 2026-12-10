-- 사용자 생성 32/40: 단계 표(job_steps)·개념 표(concepts)·단계 임대 함수·끊긴 running 작업 정리.
-- 단계 임대는 사용자 세션(탭 구동, auth.uid())으로 부른다 — service role 을 쓰지 않는다. 작업 행을 for update 로 잠가 같은 작업의 단계를 한 번에 한 탭만 잡는다.
--   (사용자 간 라운드로빈은 하지 않는다: 동시 작업은 사용자당 1개(admit_job)라 작업 잠금이 곧 사용자 단위 잠금이다.)
-- 단계 키: unique nulls not distinct (job_id, kind, concept_id). 개념 없는 단계는 작업당 kind 별 하나(AU31). 같은 단계가 다시 돌아도 job_items (job_id, slot) unique 로 초안은 1벌(UG33).
-- 끊긴 running 정리: reap_stale_jobs (service_role). 마지막 신호(시작·임대 만료·단계 종료)에서 grace 가 지난 running 작업을 finish_job 으로 failed 마감한다.
--   원장은 insert-only 그대로 — 새 행을 넣지 않고, finish_job 이 final 행 합계를 final_usd 로 확정하고 reserved_usd 를 0 으로 푼다(예약 행은 감사 기록으로 남는다).
-- 기존 함수 변경: admit_job 은 본문이 같고, 동시 작업 확인 앞에서 같은 사용자의 끊긴 작업을 먼저 정리하는 한 줄만 더했다. start_job·record_cost·finish_job 은 그대로다.

create table authoring.concepts (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references authoring.jobs(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  heading_paths jsonb not null default '[]',
  chunk_ids uuid[] not null default '{}',
  weight numeric(8,4) not null default 1 check (weight >= 0 and weight <> 'NaN'::numeric),
  target_count int not null default 0 check (target_count >= 0),
  difficulty_slots jsonb not null default '{}',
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
  kind text not null check (kind ~ '^[a-z_]{1,32}$'),
  concept_id uuid references authoring.concepts(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'skipped')),
  attempt int not null default 0 check (attempt >= 0),
  lease_until timestamptz,
  leased_by uuid, -- 임대 토큰: 단계를 끝낼 때 같은 토큰이어야 한다(만료 뒤 다른 탭이 다시 잡았으면 거부)
  not_before timestamptz not null default now(),
  error text,
  log jsonb,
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
     or p_target_count is null or p_target_count < 0 then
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
  if p_kind is null or p_kind !~ '^[a-z_]{1,32}$' then raise exception 'invalid_input' using errcode = 'P0001'; end if;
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
  select * into picked from authoring.job_steps s
  where s.job_id = p_job and (p_step is null or s.id = p_step)
    and ((s.status = 'queued' and s.not_before <= clock_timestamp())
      or (s.status = 'running' and s.lease_until <= clock_timestamp()))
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
  if p_token is null or p_status is null or p_status not in ('done', 'failed', 'skipped') then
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
  update authoring.job_steps set status = p_status, error = left(p_error, 500), log = p_log,
    lease_until = null, finished_at = clock_timestamp()
  where id = p_step;
end;
$$;

-- ---------------------------------------------------------------
-- 끊긴 running 작업 정리 (service_role: 서버·cron). p_owner 가 null 이면 모든 사용자.
-- 마지막 신호 = max(작업 시작, 단계 임대 만료·시작·종료). 거기서 grace 초가 지났으면 끊긴 것이다.
-- 마감은 finish_job 이 한다: failed + error_code 'abandoned' + final_usd = 확정 원장 합 + reserved_usd 0. 원장 행은 늘리지도 지우지도 않는다.
-- ---------------------------------------------------------------
create function authoring.reap_stale_jobs(p_owner uuid default null, p_grace_sec int default 300)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
begin
  if p_grace_sec is null or p_grace_sec < 0 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  for r in
    select j.id, j.owner_id from authoring.jobs j
    where j.status = 'running' and (p_owner is null or j.owner_id = p_owner)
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
    perform authoring.finish_job(r.owner_id, r.id, 'failed', 'abandoned');
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- admit_job: 20261209075202 본문 그대로 + 동시 작업 확인 앞에 같은 사용자의 끊긴 작업 정리 한 줄
create or replace function authoring.admit_job(
  p_owner uuid, p_kind text, p_idempotency_key text, p_params jsonb, p_gen_model text, p_judge_model text,
  p_prompt_version text, p_estimated_usd numeric, p_max_usd numeric, p_subject uuid default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := p_owner;
  s authoring.settings%rowtype;
  existing authoring.jobs%rowtype;
  new_id uuid;
  day_start timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
  month_start timestamptz := date_trunc('month', now() at time zone 'utc') at time zone 'utc';
  daily_count int;
  daily_cap int;
  user_cap numeric;
  user_spent numeric;
  global_spent numeric;
begin
  if uid is null then
    raise exception 'owner_required' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('variant', 'upload')
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 128
     or p_gen_model is null or p_judge_model is null or p_prompt_version is null
     or p_estimated_usd is null or p_max_usd is null
     or p_estimated_usd < 0 or p_max_usd < 0.001 or (p_kind = 'upload' and p_max_usd < 0.01)
     or p_estimated_usd = 'NaN'::numeric or p_max_usd = 'NaN'::numeric then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('authoring.admit:' || uid::text, 0));

  select * into existing from authoring.jobs where owner_id = uid and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('job_id', existing.id, 'status', existing.status, 'reused', true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('authoring.admit:global', 0));

  select * into s from authoring.settings limit 1;
  if not found then
    s.global_month_cap_usd := 15; s.user_month_cap_usd := 3; s.admin_month_cap_usd := 30;
    s.daily_variant_cap := 20; s.daily_upload_cap := 3; s.stop_switch := false;
  end if;

  if s.global_month_cap_usd = 'NaN'::numeric or s.user_month_cap_usd = 'NaN'::numeric or s.admin_month_cap_usd = 'NaN'::numeric
     or s.global_month_cap_usd < 0 or s.user_month_cap_usd < 0 or s.admin_month_cap_usd < 0
     or s.daily_variant_cap < 0 or s.daily_upload_cap < 0 then
    raise exception 'invalid_settings' using errcode = 'P0001';
  end if;

  if s.stop_switch then
    raise exception 'breaker' using errcode = 'P0001';
  end if;

  perform authoring.reap_stale_jobs(uid); -- 끊긴 running 작업을 먼저 마감해 동시 작업 자리와 예약금을 푼다(이 줄만 새로 더해졌다)

  if exists (select 1 from authoring.jobs j where j.owner_id = uid and j.status in ('queued', 'running')) then
    raise exception 'concurrent' using errcode = 'P0001';
  end if;

  daily_cap := case p_kind when 'variant' then s.daily_variant_cap else s.daily_upload_cap end;
  select count(*) into daily_count from authoring.jobs j
  where j.owner_id = uid and j.kind = p_kind and j.created_at >= day_start;
  if daily_count >= daily_cap then
    raise exception 'daily_cap' using errcode = 'P0001';
  end if;

  user_cap := case when coalesce((select pr.is_admin from access.profiles pr where pr.id = uid), false) then s.admin_month_cap_usd else s.user_month_cap_usd end;
  select coalesce((select sum(l.amount_usd) from authoring.cost_ledger l
                   where l.owner_id = uid and l.state = 'final' and l.created_at >= month_start), 0)
       + coalesce((select sum(j.reserved_usd) from authoring.jobs j
                   where j.owner_id = uid and j.status in ('queued', 'running')), 0)
    into user_spent;
  if round(user_spent + p_max_usd, 6) > round(user_cap, 6) then
    raise exception 'user_cap' using errcode = 'P0001';
  end if;

  select coalesce((select sum(l.amount_usd) from authoring.cost_ledger l
                   where l.state = 'final' and l.created_at >= month_start), 0)
       + coalesce((select sum(j.reserved_usd) from authoring.jobs j
                   where j.status in ('queued', 'running')), 0)
    into global_spent;
  if round(global_spent + p_max_usd, 6) > round(s.global_month_cap_usd, 6) then
    raise exception 'global_cap' using errcode = 'P0001';
  end if;

  insert into authoring.jobs (owner_id, kind, status, subject_id, idempotency_key, params, gen_model, judge_model,
                              prompt_version, estimated_usd, reserved_usd)
  values (uid, p_kind, 'queued', p_subject, p_idempotency_key, coalesce(p_params, '{}'::jsonb), p_gen_model, p_judge_model,
          p_prompt_version, p_estimated_usd, p_max_usd)
  returning id into new_id;

  insert into authoring.cost_ledger (job_id, owner_id, step, attempt, seq, state, model, amount_usd)
  values (new_id, uid, 'admission', 1, 0, 'reserved', p_gen_model, p_max_usd);

  return jsonb_build_object('job_id', new_id, 'status', 'queued', 'reused', false);
end;
$$;

-- 권한: 단계 함수 4개는 로그인 사용자(소유자 확인은 함수 안), 정리 함수는 service_role 만
revoke all on function authoring.add_concept(uuid, text, jsonb, uuid[], numeric, int, jsonb, uuid) from public, anon;
revoke all on function authoring.enqueue_step(uuid, text, uuid, timestamptz) from public, anon;
revoke all on function authoring.acquire_step(uuid, uuid, int) from public, anon;
revoke all on function authoring.complete_step(uuid, uuid, text, text, jsonb) from public, anon;
revoke all on function authoring.reap_stale_jobs(uuid, int) from public, anon, authenticated;
grant execute on function authoring.add_concept(uuid, text, jsonb, uuid[], numeric, int, jsonb, uuid) to authenticated, service_role;
grant execute on function authoring.enqueue_step(uuid, text, uuid, timestamptz) to authenticated, service_role;
grant execute on function authoring.acquire_step(uuid, uuid, int) to authenticated, service_role;
grant execute on function authoring.complete_step(uuid, uuid, text, text, jsonb) to authenticated, service_role;
grant execute on function authoring.reap_stale_jobs(uuid, int) to service_role;
