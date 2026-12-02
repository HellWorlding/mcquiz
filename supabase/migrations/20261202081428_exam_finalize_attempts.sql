-- 모의고사 확정이 문항별 풀이 기록(learning.attempts)을 같은 트랜잭션에서 남긴다 (ME16: 제출 1회당 문항별 1건).
-- 응시 행 for update 아래 "아직 미제출" 분기 안에서만 insert 하므로 재호출·동시 제출·exam_start 안 확정 모두 정확히 한 번.
-- 함수 본문만 바꾼다(create or replace 는 기존 execute 권한 회수를 유지한다).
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
