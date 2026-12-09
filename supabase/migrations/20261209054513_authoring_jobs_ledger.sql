-- 사용자 생성 5/40 (T-099): authoring 스키마와 표 4개 — settings·jobs·job_items·cost_ledger. 기능 코드·한도 함수는 없다(조각 6).
-- 읽기: jobs·job_items 는 소유자만(params 에 사용자가 쓴 자유 문장이 든다, UG1). cost_ledger 는 소유자 또는 관리자(비용 감시용, 금액·토큰·모델만 든다). settings 는 관리자만. 쓰기: 사용자 세션은 전부 막고 service_role·(조각 6 의) security definer 함수만 쓴다.
-- 관리자용 작업 목록 뷰는 필요해질 때 만든다(조각 25).
-- supabase/config.toml [api] schemas 와 원격 PostgREST 노출 목록은 이 마이그레이션에서 건드리지 않는다(조각 7).

create schema if not exists authoring;
grant usage on schema authoring to anon, authenticated, service_role;
alter default privileges in schema authoring grant all on tables to authenticated, service_role;
alter default privileges in schema authoring grant all on sequences to authenticated, service_role;
-- 함수는 service_role 에만 기본 부여한다(PUBLIC 의 기본 execute 도 걷는다). 조각 6 의 security definer 함수는 필요한 역할에 명시적으로 grant 한다
alter default privileges in schema authoring revoke execute on functions from public;
alter default privileges in schema authoring grant all on functions to service_role;

-- ---------------------------------------------------------------
-- settings: 단일 행 (singleton 이 true 로 고정된 primary key 라 둘째 행이 들어갈 수 없다)
-- ---------------------------------------------------------------
create table authoring.settings (
  singleton boolean primary key default true check (singleton),
  global_month_cap_usd numeric(10,6) not null default 15 check (global_month_cap_usd >= 0),
  user_month_cap_usd numeric(10,6) not null default 3 check (user_month_cap_usd >= 0),
  admin_month_cap_usd numeric(10,6) not null default 30 check (admin_month_cap_usd >= 0),
  daily_variant_cap int not null default 20 check (daily_variant_cap >= 0),
  daily_upload_cap int not null default 3 check (daily_upload_cap >= 0),
  stop_switch boolean not null default false,
  step_budget_sec int not null default 60 check (step_budget_sec >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references access.profiles(id) on delete set null
);
comment on table authoring.settings is '사용자 생성 운영 설정(단일 행): 월·일 한도, 긴급 정지 스위치, 단계 예산. 관리자만 읽고 고친다';
insert into authoring.settings default values;

-- ---------------------------------------------------------------
-- jobs: 사용자 생성 작업(변형·업로드) 한 건
-- ---------------------------------------------------------------
create table authoring.jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references access.profiles(id) on delete cascade,
  kind text not null check (kind in ('variant', 'upload')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  subject_id uuid references catalog.subjects(id) on delete set null, -- 생성물이 들어갈 개인 과목. 접수 때는 null 일 수 있다
  parent_job_id uuid references authoring.jobs(id) on delete set null,
  idempotency_key text not null,
  params jsonb not null default '{}',
  gen_model text not null,
  judge_model text not null,
  prompt_version text not null,
  estimated_usd numeric(10,6) not null default 0 check (estimated_usd >= 0),
  reserved_usd numeric(10,6) not null default 0 check (reserved_usd >= 0),
  final_usd numeric(10,6) check (final_usd >= 0),
  error_code text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (owner_id, idempotency_key)
);
comment on table authoring.jobs is '사용자 생성 작업 한 건(변형·업로드): 소유자, 상태, 모델·프롬프트 버전, 예상·예약·최종 비용';
create index jobs_owner_created_idx on authoring.jobs (owner_id, created_at desc);
create index jobs_owner_active_idx on authoring.jobs (owner_id) where status in ('queued', 'running'); -- 동시 1개 확인용

-- ---------------------------------------------------------------
-- job_items: 작업 안의 슬롯 하나(문항 한 개 생성)
-- ---------------------------------------------------------------
create table authoring.job_items (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references authoring.jobs(id) on delete cascade,
  slot int not null,
  parent_question_id uuid references catalog.questions(id) on delete set null,
  question_id uuid references catalog.questions(id) on delete set null, -- 생성 결과
  verdict text not null default 'pending' check (verdict in ('pending', 'passed', 'rejected', 'failed')),
  reason_code text,
  attempt int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id, slot)
);
comment on table authoring.job_items is '작업의 슬롯별 결과: 원문항, 생성 문항, 판정(통과·반려·실패)과 사유';
create index job_items_parent_question_idx on authoring.job_items (parent_question_id) where parent_question_id is not null;
create index job_items_question_idx on authoring.job_items (question_id) where question_id is not null;

-- ---------------------------------------------------------------
-- cost_ledger: 삽입 전용 비용 원장 (예약 → 확정). 고치거나 지우지 않는다
-- ---------------------------------------------------------------
create table authoring.cost_ledger (
  id uuid primary key default gen_random_uuid(),
  -- 원장 불변(UG23)은 권한으로 지키고, 계정 삭제 때만 함께 사라진다(jobs 는 profiles 에 cascade)
  job_id uuid not null references authoring.jobs(id) on delete cascade,
  owner_id uuid not null, -- jobs.owner_id 의 사본: 월 합계를 조인 없이 센다
  step text not null,
  attempt int not null,
  seq int not null,
  state text not null check (state in ('reserved', 'final')),
  model text,
  input_tokens int,
  output_tokens int,
  unit_input_usd_per_1m numeric(12,6) check (unit_input_usd_per_1m >= 0),
  unit_output_usd_per_1m numeric(12,6) check (unit_output_usd_per_1m >= 0),
  amount_usd numeric(12,6) not null check (amount_usd >= 0),
  created_at timestamptz not null default now(),
  unique (job_id, step, attempt, seq)
);
comment on table authoring.cost_ledger is '사용자 생성 비용 원장(삽입 전용): 호출 단위 예약·확정 금액, 단가 스냅샷. 월 합계의 근거';
create index cost_ledger_owner_created_idx on authoring.cost_ledger (owner_id, created_at);

-- ---------------------------------------------------------------
-- RLS: select 만 정책을 둔다. insert/update/delete 정책이 없으므로 사용자 세션의 쓰기는 모두 막힌다
-- ---------------------------------------------------------------
alter table authoring.settings enable row level security;
alter table authoring.jobs enable row level security;
alter table authoring.job_items enable row level security;
alter table authoring.cost_ledger enable row level security;

create policy "settings: admin read" on authoring.settings
  for select to authenticated using ((select access.is_admin()));
create policy "settings: admin update" on authoring.settings
  for update to authenticated using ((select access.is_admin())) with check ((select access.is_admin()));

-- jobs·job_items: 관리자 가지 없음 — params 에 사용자 자유 문장이 들어 있다(UG1)
create policy "jobs: read own" on authoring.jobs
  for select to authenticated
  using (owner_id = (select auth.uid()));

create policy "job_items: read own" on authoring.job_items
  for select to authenticated
  using (job_id in (select j.id from authoring.jobs j where j.owner_id = (select auth.uid())));

create policy "cost_ledger: read own or admin" on authoring.cost_ledger
  for select to authenticated
  using (owner_id = (select auth.uid()) or (select access.is_admin()));

-- 기본 권한(grant all)을 걷어 내고 필요한 만큼만 준다 — 정책과 별개로 권한 단계에서도 막는 두 겹 (knowledge.ai_usage 와 같다)
revoke all on authoring.settings, authoring.jobs, authoring.job_items, authoring.cost_ledger from anon, authenticated;
grant select on authoring.jobs, authoring.job_items, authoring.cost_ledger to authenticated;
grant select, update on authoring.settings to authenticated;
grant all on authoring.settings, authoring.jobs, authoring.job_items, authoring.cost_ledger to service_role;

-- 원장은 service_role 도 고치거나 지우지 못한다(select·insert 만). 작업·계정 삭제의 FK cascade 는 표 소유자 권한으로 돌아 영향이 없다
revoke update, delete, truncate on authoring.cost_ledger from service_role;
