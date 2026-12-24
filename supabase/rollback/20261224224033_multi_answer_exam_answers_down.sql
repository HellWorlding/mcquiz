-- 되돌리기(수동 실행): 복수 정답 7/12 모의고사 답안·채점.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261224224033_multi_answer_exam_answers_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261224224033
-- 순서: ① 앱을 이 조각 이전 빌드로 먼저 되돌리고 배포를 확인한다 — 이 조각의 앱은 답안을 exam_answer(p_ords) 로만 저장하므로,
--          DB 를 먼저 내리면 앱을 되돌릴 때까지 모의고사 답안 저장이 모두 실패한다(옛 앱은 새 DB 에서도 돈다: 옛 서명 껍데기).
--       ② 이 파일(이 뒤 조각의 롤백이 있으면 그것을 먼저) → ③ 접두어 역순으로 앞 조각 롤백
--          (… → 20261224220147_multi_answer_record_attempt_down.sql → … → 20261224203411_multi_answer_expand_down.sql).
-- 잃는 것: 없음(답안·답안 선지·풀이 행은 남는다). 다만 고른 선지가 2개 이상인 답안(selected_ord = null)은 옛 채점에서 안 푼 문항(오답)이 되고,
--          옛 exam_answer 는 6~10번 선지를 다시 거부한다. 이미 저장된 6~10 값은 남도록 검사를 not valid 로 붙인다.
-- 아래 두 함수는 20261202075506_exam_sittings.sql(exam_answer)·20261202081428_exam_finalize_attempts.sql(exam_finalize) 의 정의를 그대로 옮긴 것이다
-- (exam_answer 는 create → create or replace 만 다르다).
begin;
set local lock_timeout = '5s';
drop function if exists learning.exam_answer(uuid, uuid, int[], boolean);

alter table learning.exam_answers drop constraint exam_answers_selected_ord_check;
alter table learning.exam_answers add constraint exam_answers_selected_ord_check
  check (selected_ord is null or selected_ord between 1 and 5) not valid;

create or replace function learning.exam_answer(p_sitting uuid, p_question uuid, p_ord int, p_confused boolean default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_s learning.exam_sittings;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다' using errcode = '42501';
  end if;
  select * into v_s from learning.exam_sittings s where s.id = p_sitting and s.user_id = v_uid for update;
  if not found then
    raise exception '응시를 찾을 수 없습니다' using errcode = 'P0002';
  end if;
  if v_s.submitted_at is not null then
    raise exception '이미 제출한 응시입니다' using errcode = '22023';
  end if;
  -- 유예 5초: TS 도메인 EXAM_GRACE_SEC=5 와 같은 값
  if clock_timestamp() > v_s.started_at + make_interval(secs => v_s.duration_sec + 5) then
    raise exception '시험 시간이 끝났습니다' using errcode = '22023';
  end if;
  if p_question is null or not (p_question = any (v_s.question_ids)) then
    raise exception '시험지에 없는 문항입니다' using errcode = '22023';
  end if;
  if p_ord is not null and p_ord not between 1 and 5 then
    raise exception '선지 번호는 1~5 입니다' using errcode = '22023';
  end if;

  insert into learning.exam_answers as a (sitting_id, question_id, selected_ord, confused, answered_at)
  values (p_sitting, p_question, p_ord, coalesce(p_confused, false), clock_timestamp())
  on conflict (sitting_id, question_id) do update
    set selected_ord = excluded.selected_ord, confused = coalesce(p_confused, a.confused), answered_at = excluded.answered_at;
end $$;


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

  -- 풀이 기록: 시험지 문항마다 1행, 시각은 submitted_at. 안 푼 문항(답안 없음·ord null)은 오답(D-031 Q2).
  -- 삭제된 문항(catalog.questions 에 없음)은 건너뛴다(ME11). 시험지 순서대로 넣는다.
  insert into learning.attempts (user_id, question_id, selected_ord, is_correct, confused, elapsed_sec, created_at)
  select v_s.user_id, t.qid, a.selected_ord, coalesce(a.is_correct, false), coalesce(a.confused, false), null, v_s.submitted_at
  from unnest(v_s.question_ids) with ordinality as t(qid, n)
  join catalog.questions q on q.id = t.qid
  left join learning.exam_answers a on a.sitting_id = p_sitting and a.question_id = t.qid
  order by t.n;

  return v_s;
end $$;
commit;
