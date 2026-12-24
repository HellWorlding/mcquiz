-- 복수 정답 7/12: 모의고사 답안·채점 (PRD-multi-answer §4.2·§7-6~7-8, 불변식 MA4·MA9·MA12·MA15·MA17).
-- 1. exam_answers.selected_ord 검사 1~5 → 1~10 (캡틴 지시 2026-12-25: 선지 2~10개).
-- 2. learning.exam_answer(p_ords int[]): 답안 행 + 답안 선지(exam_answer_choices) 전체를 한 호출(한 트랜잭션)로 교체한다.
--    고른 ord 는 1~10 이고, 새로 고른 ord 는 그 문항의 선지여야 한다(MA4). 이미 저장된 ord 는 다시 검사하지 않는다 —
--    응시 중 재반입으로 선지가 줄거나 문항이 지워져도 헷갈림 토글·다른 문항 저장·수동 제출이 막히지 않게(그 답안은 제출 때 오답). 옛 열 selected_ord 는 같은 문장에서 MA9 값(1개면 그 ord, 아니면 null)으로
--    채워 지연 동기화 트리거(exam_answers_sync_choices)가 아무 일도 하지 않게 한다. 정오는 돌려주지 않는다(MA17).
--    옛 서명 exam_answer(p_ord int) 는 전환 기간 동안 옛 앱을 위해 남기되, 새 함수로 넘기는 얇은 껍데기로 바꾼다
--    (같은 검사를 거친다 — 1~5 검사도 여기서 1~10 + 실제 선지 검사로 바뀐다). 옛 서명은 정리 단계(조각 12)에서 지운다.
-- 3. learning.exam_finalize: 집합 채점(MA12·MA15)을 문항마다 반복하지 않고 한 문장으로(§7-8). 고른 선지가 없는 답안(안 푼 문항·
--    헷갈림만)·답안 행이 없는 문항·정답 미지정·삭제된 문항·지금은 없는 선지가 섞인 답안은 오답(기존 ME 규칙 그대로). 풀이 기록(attempts)과 고른 선지
--    (attempt_choices)를 같은 트랜잭션에서 집합으로 복사한다. 확정 뼈대(잠금·이미 제출·시각·사유)는
--    20261202081428_exam_finalize_attempts.sql 의 본문을 그대로 옮겼다(옮긴 32줄, 바뀐 곳은 채점 문장과 풀이 복사 문장뿐).

set local lock_timeout = '5s';

-- 1. 답안의 옛 열 검사 넓히기 --------------------------------------------------------
-- 넓히는 변경이라 기존 행은 모두 통과한다. 표가 작아 한 번에 검사한다(drop 이 이미 배타 잠금을 잡는다).
alter table learning.exam_answers drop constraint exam_answers_selected_ord_check;
alter table learning.exam_answers add constraint exam_answers_selected_ord_check
  check (selected_ord is null or selected_ord between 1 and 10);

-- 2. 답안 저장 (ord 목록) ----------------------------------------------------------------
-- 본인 · 미제출 · 지금 <= 마감 + 5초 유예 · 시험지 안 문항일 때만(ME4). 응시 행을 for update 로 잠근 뒤 검사한다.
-- p_ords 가 null 이거나 비면 선택 해제(헷갈림 표시만 남을 수 있다). p_confused 가 null 이면 기존 헷갈림 표시를 유지한다.
-- 거부되면 기존 답안·답안 선지는 그대로다(검사가 쓰기보다 앞, 함수 한 번 = 한 트랜잭션).
create function learning.exam_answer(p_sitting uuid, p_question uuid, p_ords int[], p_confused boolean default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_s learning.exam_sittings;
  v_ords int[];
  v_bad int;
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
  -- 같은 ord 는 한 번만. null 원소·범위 밖은 거부
  if array_position(coalesce(p_ords, '{}'), null) is not null
     or exists (select 1 from unnest(coalesce(p_ords, '{}')) o where o not between 1 and 10) then
    raise exception '선지 번호는 1~10 입니다' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct o order by o), '{}') into v_ords from unnest(coalesce(p_ords, '{}')) o;
  -- MA4: 새로 고른 ord(지금 저장된 답안 선지에 없는 것)가 그 문항의 선지인지. 이미 저장된 ord 는 다시 검사하지 않는다
  -- (선지는 응시 화면에 이미 보이므로 이 검사가 새로 알려 주는 것은 없다)
  select count(*) into v_bad from unnest(v_ords) o
   where not exists (select 1 from learning.exam_answer_choices e where e.sitting_id = p_sitting and e.question_id = p_question and e.ord = o)
     and not exists (select 1 from catalog.choices c where c.question_id = p_question and c.ord = o);
  if v_bad > 0 then
    raise exception '이 문항에 없는 선지입니다' using errcode = '22023';
  end if;

  insert into learning.exam_answers as a (sitting_id, question_id, selected_ord, confused, answered_at)
  values (p_sitting, p_question, case when cardinality(v_ords) = 1 then v_ords[1] end, coalesce(p_confused, false), clock_timestamp())
  on conflict (sitting_id, question_id) do update
    set selected_ord = excluded.selected_ord, confused = coalesce(p_confused, a.confused), answered_at = excluded.answered_at;
  -- 답안 선지 전체 교체(§7-7: 문항 하나당 한 호출)
  delete from learning.exam_answer_choices c where c.sitting_id = p_sitting and c.question_id = p_question;
  insert into learning.exam_answer_choices (sitting_id, question_id, ord) select p_sitting, p_question, o from unnest(v_ords) o;
end $$;
revoke all on function learning.exam_answer(uuid, uuid, int[], boolean) from public, anon, service_role;
grant execute on function learning.exam_answer(uuid, uuid, int[], boolean) to authenticated;

-- 옛 서명(옛 앱의 p_ord 하나): 새 함수로 넘긴다. create or replace 라 기존 execute 권한(authenticated 만)이 그대로다
create or replace function learning.exam_answer(p_sitting uuid, p_question uuid, p_ord int, p_confused boolean default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform learning.exam_answer(p_sitting, p_question, case when p_ord is null then '{}'::int[] else array[p_ord] end, p_confused);
end $$;

-- 3. 제출 확정 + 집합 채점 + 풀이 기록 ---------------------------------------------------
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

  -- 채점(Q-25 A): 답안별 고른 ord 집합과 문항별 정답 ord 집합이 같을 때만 정답. 둘 중 하나라도 없으면 오답(MA15)
  with picked as (
    select c.question_id, array_agg(c.ord order by c.ord) as ords
      from learning.exam_answer_choices c where c.sitting_id = p_sitting group by c.question_id
  ), keyed as (
    select ch.question_id, array_agg(ch.ord order by ch.ord) as ords
      from catalog.choices ch where ch.is_correct and ch.question_id = any (v_s.question_ids) group by ch.question_id
  ), graded as (
    select e.question_id, p.ords = k.ords as ok
      from learning.exam_answers e
      left join picked p on p.question_id = e.question_id
      left join keyed k on k.question_id = e.question_id
     where e.sitting_id = p_sitting
  )
  update learning.exam_answers a
     set is_correct = coalesce(g.ok, false)
    from graded g
   where a.sitting_id = p_sitting and a.question_id = g.question_id;
  select count(*) into v_correct from learning.exam_answers a where a.sitting_id = p_sitting and a.is_correct;

  update learning.exam_sittings s
  set submitted_at = least(v_now, v_deadline),
      submit_reason = case when v_now >= v_deadline then 'timeout' else 'manual' end,
      correct_count = v_correct
  where s.id = p_sitting
  returning s.* into v_s;

  -- 풀이 기록: 시험지 문항마다 1행, 시각은 submitted_at. 안 푼 문항(답안 없음·고른 선지 없음)은 오답(D-031 Q2).
  -- 삭제된 문항(catalog.questions 에 없음)은 건너뛴다(ME11). 시험지 순서대로 넣고, 고른 선지를 같은 문장에서 복사한다.
  -- 옛 열 selected_ord 는 고른 선지와 같은 집합의 MA9 값이라 지연 동기화 트리거(attempts_sync_choices)는 아무 일도 하지 않는다.
  with picked as (
    select c.question_id, array_agg(c.ord order by c.ord) as ords
      from learning.exam_answer_choices c where c.sitting_id = p_sitting group by c.question_id
  ), ins as (
    insert into learning.attempts (user_id, question_id, selected_ord, is_correct, confused, elapsed_sec, created_at)
    select v_s.user_id, t.qid, case when cardinality(p.ords) = 1 then p.ords[1] end, coalesce(a.is_correct, false), coalesce(a.confused, false), null, v_s.submitted_at
    from unnest(v_s.question_ids) with ordinality as t(qid, n)
    join catalog.questions q on q.id = t.qid
    left join learning.exam_answers a on a.sitting_id = p_sitting and a.question_id = t.qid
    left join picked p on p.question_id = t.qid
    order by t.n
    returning id, question_id
  )
  insert into learning.attempt_choices (attempt_id, ord)
  select ins.id, o from ins join picked p on p.question_id = ins.question_id cross join unnest(p.ords) o;

  return v_s;
end $$;
