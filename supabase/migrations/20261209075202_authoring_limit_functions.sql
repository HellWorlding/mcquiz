-- 사용자 생성 6/40 (T-100): 작업 접수(admit_job)·시작(start_job)·비용 기록(record_cost)·마감(finish_job).
-- 한도 판단은 DB 에서 원자적으로 한다(UG20~23·25·33·35·36). 순수 규칙 src/contexts/authoring/domain/limits.ts(decideAdmission)와
-- 판단 순서·경계·사유 코드가 같다: stop_switch→breaker, concurrent, daily_cap, user_cap, global_cap (=cap 허용).
-- 거부는 raise exception '<코드>' using errcode='P0001' (knowledge.ai_usage_consume_counted 와 같은 방식).
-- 월·일 경계는 UTC 기준이다(달력 월·일을 UTC 로 자른다).
-- 월 합계 = 원장의 state='final' 합 + status in ('queued','running') 인 작업의 jobs.reserved_usd 합.
--   원장은 삽입 전용이라 예약 행(state='reserved')은 감사 기록으로만 남고, 예약 해제는 finish_job 이 jobs.reserved_usd=0 으로 표현한다.
-- 서버 use case(service_role) 만 호출한다: 소유자는 인자 p_owner 로 받고(service 호출에선 auth.uid() 가 null), 금액(p_max_usd 등)은 서버가 설정 표로 계산해 넘긴다. 사용자가 직접 부를 수 없다.
-- 쓰기 표 권한은 건드리지 않는다. 함수는 service_role 에만 execute 를 명시 부여한다.

-- numeric 의 'NaN' 은 >= 0 check 를 통과한다. 한도 열에는 NaN 을 막는다(함수도 읽을 때 한 번 더 막는다: invalid_settings)
alter table authoring.settings
  add constraint settings_caps_not_nan check (
    global_month_cap_usd <> 'NaN'::numeric and user_month_cap_usd <> 'NaN'::numeric and admin_month_cap_usd <> 'NaN'::numeric);

create function authoring.admit_job(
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
  -- 방어: kind 별 최소 예약(variant 0.001, upload 0.01) 미만도 invalid_input
  if p_kind is null or p_kind not in ('variant', 'upload')
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 128
     or p_gen_model is null or p_judge_model is null or p_prompt_version is null
     or p_estimated_usd is null or p_max_usd is null
     or p_estimated_usd < 0 or p_max_usd < 0.001 or (p_kind = 'upload' and p_max_usd < 0.01)
     or p_estimated_usd = 'NaN'::numeric or p_max_usd = 'NaN'::numeric then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;

  -- 사용자별 잠금(같은 사용자의 동시 접수를 한 줄로 세운다) → 전체 잠금(전체 월 합계 경쟁 방지). 잠금 순서는 항상 같다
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

  -- 설정값이 NaN·음수면 한도를 믿을 수 없다: 닫는다(fail-closed)
  if s.global_month_cap_usd = 'NaN'::numeric or s.user_month_cap_usd = 'NaN'::numeric or s.admin_month_cap_usd = 'NaN'::numeric
     or s.global_month_cap_usd < 0 or s.user_month_cap_usd < 0 or s.admin_month_cap_usd < 0
     or s.daily_variant_cap < 0 or s.daily_upload_cap < 0 then
    raise exception 'invalid_settings' using errcode = 'P0001';
  end if;

  if s.stop_switch then
    raise exception 'breaker' using errcode = 'P0001';
  end if;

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
  -- domain limits.ts 와 같다: 합산한 뒤 한 번만 소수 6자리로 반올림해 비교(=cap 허용)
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

create function authoring.start_job(p_owner uuid, p_job uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := p_owner;
begin
  if uid is null then
    raise exception 'owner_required' using errcode = '22023';
  end if;
  if not exists (select 1 from authoring.jobs where id = p_job and owner_id = uid) then
    raise exception 'start_job: 내 작업이 아닙니다' using errcode = '42501';
  end if;
  update authoring.jobs set status = 'running', started_at = coalesce(started_at, now())
  where id = p_job and owner_id = uid and status = 'queued';
end;
$$;

create function authoring.record_cost(
  p_owner uuid, p_job uuid, p_step text, p_attempt int, p_seq int, p_model text,
  p_input_tokens int, p_output_tokens int, p_unit_in numeric, p_unit_out numeric
) returns numeric language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := p_owner;
  amount numeric;
  inserted uuid;
  job_status text;
  prior numeric;
begin
  if uid is null then
    raise exception 'owner_required' using errcode = '22023';
  end if;
  -- 작업 행을 먼저 잠가 finish_job 과 직렬화한다(마감 합계와 새 비용 기록이 엇갈리지 않게)
  select j.status into job_status from authoring.jobs j where j.id = p_job and j.owner_id = uid for update;
  if not found then
    raise exception 'record_cost: 내 작업이 아닙니다' using errcode = '42501';
  end if;
  if p_step is null or p_attempt is null or p_seq is null
     or p_input_tokens is null or p_output_tokens is null or p_unit_in is null or p_unit_out is null
     or p_input_tokens < 0 or p_output_tokens < 0 or p_unit_in < 0 or p_unit_out < 0
     or p_unit_in = 'NaN'::numeric or p_unit_out = 'NaN'::numeric then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  amount := round((p_input_tokens::numeric * p_unit_in + p_output_tokens::numeric * p_unit_out) / 1000000, 6);
  -- 이미 있는 (step, attempt, seq) 는 기존 금액을 돌려준다(멱등, 마감 뒤에도). 새 키는 마감된 작업에 받지 않는다
  select l.amount_usd into prior from authoring.cost_ledger l
  where l.job_id = p_job and l.step = p_step and l.attempt = p_attempt and l.seq = p_seq;
  if found then
    return prior;
  end if;
  if job_status in ('done', 'failed', 'cancelled') then
    raise exception 'job_finished' using errcode = 'P0001';
  end if;
  insert into authoring.cost_ledger (job_id, owner_id, step, attempt, seq, state, model, input_tokens, output_tokens,
                                     unit_input_usd_per_1m, unit_output_usd_per_1m, amount_usd)
  values (p_job, uid, p_step, p_attempt, p_seq, 'final', p_model, p_input_tokens, p_output_tokens, p_unit_in, p_unit_out, amount)
  on conflict (job_id, step, attempt, seq) do nothing
  returning id into inserted;
  if inserted is null then
    -- 같은 호출을 다시 기록하려는 경우: 먼저 남은 금액을 돌려준다(멱등)
    select l.amount_usd into amount from authoring.cost_ledger l
    where l.job_id = p_job and l.step = p_step and l.attempt = p_attempt and l.seq = p_seq;
  end if;
  return amount;
end;
$$;

create function authoring.finish_job(p_owner uuid, p_job uuid, p_status text, p_error_code text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := p_owner;
  total numeric;
begin
  if uid is null then
    raise exception 'owner_required' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('done', 'failed', 'cancelled') then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  perform 1 from authoring.jobs j where j.id = p_job and j.owner_id = uid for update; -- record_cost 와 직렬화
  if not found then
    raise exception 'finish_job: 내 작업이 아닙니다' using errcode = '42501';
  end if;
  -- 잠근 뒤 별도 문장으로 합계를 읽는다(잠금 전에 읽은 스냅샷으로 합계를 쓰지 않는다)
  select coalesce(sum(l.amount_usd), 0) into total from authoring.cost_ledger l where l.job_id = p_job and l.state = 'final';
  -- 이미 끝난 작업은 바꾸지 않는다(멱등). 예약 해제 = reserved_usd 0, 원장의 예약 행은 감사 기록으로 남긴다
  update authoring.jobs j set
    status = p_status,
    error_code = p_error_code,
    final_usd = total,
    reserved_usd = 0,
    started_at = coalesce(j.started_at, now()),
    finished_at = now()
  where j.id = p_job and j.owner_id = uid and j.status in ('queued', 'running');
end;
$$;

-- service_role 만 실행한다(PUBLIC·anon·authenticated 는 걷는다)
revoke all on function authoring.admit_job(uuid, text, text, jsonb, text, text, text, numeric, numeric, uuid) from public, anon, authenticated;
revoke all on function authoring.start_job(uuid, uuid) from public, anon, authenticated;
revoke all on function authoring.record_cost(uuid, uuid, text, int, int, text, int, int, numeric, numeric) from public, anon, authenticated;
revoke all on function authoring.finish_job(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function authoring.admit_job(uuid, text, text, jsonb, text, text, text, numeric, numeric, uuid) to service_role;
grant execute on function authoring.start_job(uuid, uuid) to service_role;
grant execute on function authoring.record_cost(uuid, uuid, text, int, int, text, int, int, numeric, numeric) to service_role;
grant execute on function authoring.finish_job(uuid, uuid, text, text) to service_role;
