-- 롤백: 20261210013044_authoring_job_steps — 단계·개념 표와 함수 5개를 지우고 admit_job 을 20261209075202 본문(끊긴 작업 정리 없음)으로 되돌린다(단계·개념 데이터가 사라진다).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261210013044_authoring_job_steps_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261210013044 --linked`(캡틴 실행)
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

drop function if exists authoring.reap_stale_jobs(uuid, int);
drop function if exists authoring.complete_step(uuid, uuid, text, text, jsonb);
drop function if exists authoring.acquire_step(uuid, uuid, int);
drop function if exists authoring.enqueue_step(uuid, text, uuid, timestamptz);
drop function if exists authoring.add_concept(uuid, text, jsonb, uuid[], numeric, int, jsonb, uuid);
drop table if exists authoring.job_steps;
drop table if exists authoring.concepts;
