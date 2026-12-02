-- 롤백: 20261202081428_exam_finalize_attempts 를 되돌린다 — exam_finalize 를 풀이 기록 없는 이전 본문으로.
-- 이미 남은 모의고사 풀이 기록(learning.attempts)은 지우지 않는다(일반 풀이와 구분할 열이 없다).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261202081428_exam_finalize_attempts_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261202081428 --linked`(캡틴 실행)
begin;

create or replace function learning.exam_finalize(p_sitting uuid)
returns learning.exam_sittings
language plpgsql security definer set search_path = '' as $$
declare
  v_s learning.exam_sittings;
  v_now timestamptz;
  v_deadline timestamptz;
  v_correct int;
begin
  select * into v_s from learning.exam_sittings s where s.id = p_sitting for update;
  if not found then
    raise exception '응시를 찾을 수 없습니다' using errcode = 'P0002';
  end if;
  if v_s.submitted_at is not null then
    return v_s;
  end if;
  v_now := clock_timestamp();
  v_deadline := v_s.started_at + make_interval(secs => v_s.duration_sec);

  update learning.exam_answers a
  set is_correct = coalesce((select a.selected_ord = q.correct_choice from catalog.questions q where q.id = a.question_id), false)
  where a.sitting_id = p_sitting;
  select count(*) into v_correct from learning.exam_answers a where a.sitting_id = p_sitting and a.is_correct;

  update learning.exam_sittings s
  set submitted_at = least(v_now, v_deadline),
      submit_reason = case when v_now >= v_deadline then 'timeout' else 'manual' end,
      correct_count = v_correct
  where s.id = p_sitting
  returning s.* into v_s;
  return v_s;
end $$;

commit;
