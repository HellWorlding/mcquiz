-- 복수 정답 6/12: 풀이 기록 (PRD-multi-answer §4.2·§7-5, 불변식 MA4·MA9·MA12·MA13·MA16).
-- 1. learning.record_attempt: 풀이 + 고른 선지를 한 호출(한 트랜잭션)로 기록하고 서버가 선지의 정답 표시(choices.is_correct)로 채점한다.
--    클라이언트는 정오를 보내지 않는다. 옛 열 selected_ord 는 같은 문장에서 MA9 값으로 채워 지연 동기화 트리거가 아무 일도 하지 않게 한다.
--    attempt_choices 에 authenticated 직접 쓰기 권한은 열지 않는다 — 이 함수(security definer)로만 쓴다.
--    learning.attempts 의 authenticated 직접 update 는 confused 열만 남긴다.
-- 2. learning.unit_progress: 진행 문서(quiz_sessions.answers jsonb)의 "답함" 판정이 새 모양(selectedOrds 목록)도 본다.
--    최신 정의(20261212161745_catalog_check_questions)를 그대로 옮기고 판정 줄만 바꿨다. 옛 모양(selectedOrd)도 계속 답함이다.

-- 1. 풀이 기록 ------------------------------------------------------------------
create function learning.record_attempt(p_question uuid, p_ords int[], p_confused boolean default false, p_elapsed_sec int default null)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  v_subject uuid;
  v_kind text;
  v_lesson uuid;
  v_ords int[];
  v_valid int;
  v_correct int[];
  v_id uuid;
begin
  if uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  -- 문항 읽기 권한("questions: read" 와 같은 결과). 정책 조건을 베끼지 않고 기존 보조 함수를 쓴다:
  -- 과목 = access.readable_subject_ids(), 레슨에 붙은 개념 확인 문항 = learning.lesson_subject_for_caller(레슨 가시성),
  -- 레슨에서 떨어진 개념 확인 문항 = 편집자(curriculum.editable_subject_ids()). 읽을 수 없으면 없는 문항과 같은 오류(존재를 알리지 않는다)
  select q.subject_id, q.kind, q.lesson_id into v_subject, v_kind, v_lesson
    from catalog.questions q
   where q.id = p_question and q.subject_id in (select access.readable_subject_ids());
  if not found then
    raise exception 'question_not_found' using errcode = 'P0002';
  end if;
  if v_kind = 'check' then
    if v_lesson is null then
      if not exists (select 1 from curriculum.editable_subject_ids() e where e = v_subject) then
        raise exception 'question_not_found' using errcode = 'P0002';
      end if;
    else
      begin
        perform learning.lesson_subject_for_caller(v_lesson);
      exception when sqlstate 'P0002' then
        raise exception 'question_not_found' using errcode = 'P0002';
      end;
    end if;
  end if;

  -- 같은 ord 는 한 번만(MA4 뒷부분). null 이 섞이면 아래 개수 검사에서 걸린다
  select coalesce(array_agg(distinct o order by o), '{}') into v_ords from unnest(coalesce(p_ords, '{}')) o;
  -- 선지를 한 번 훑어 MA4(고른 ord 가 그 문항의 선지인지)와 정답 집합을 함께 구한다
  select count(*) filter (where c.ord = any (v_ords)), coalesce(array_agg(c.ord order by c.ord) filter (where c.is_correct), '{}')
    into v_valid, v_correct
    from catalog.choices c
    where c.question_id = p_question;
  if v_valid <> cardinality(v_ords) then
    raise exception 'invalid_choice' using errcode = '22023';
  end if;

  -- 채점 (Q-25 A): 정답이 없거나(MA13) 고른 선지가 없으면(헷갈림만, MA5) 미채점, 아니면 집합이 같을 때만 정답(MA12)
  insert into learning.attempts (user_id, question_id, selected_ord, is_correct, confused, elapsed_sec)
  values (
    uid,
    p_question,
    case when cardinality(v_ords) = 1 then v_ords[1] end,
    case when cardinality(v_correct) = 0 or cardinality(v_ords) = 0 then null else v_ords = v_correct end,
    coalesce(p_confused, false),
    p_elapsed_sec
  )
  returning id into v_id;
  insert into learning.attempt_choices (attempt_id, ord) select v_id, o from unnest(v_ords) o;
  return v_id;
end $$;
revoke all on function learning.record_attempt(uuid, int[], boolean, int) from public, anon, authenticated;
grant execute on function learning.record_attempt(uuid, int[], boolean, int) to authenticated;

-- 풀이 직접 갱신은 confused 만 (앱의 직접 update 는 attemptRepo.setConfused 하나). selected_ord·is_correct 를 바꿔 정오를 위조하거나
-- 동기화 트리거로 그 문항에 없는 ord 를 넣는(MA4·MA16) 길을 막는다. 직접 insert 회수는 정리 단계(조각 12)
revoke update on learning.attempts from authenticated;
grant update (confused) on learning.attempts to authenticated;

-- 2. 단원 진행: 답함 = 고른 선지 목록이 비어 있지 않음(새 모양) 또는 selectedOrd 가 있음(옛 모양) ------------------
CREATE OR REPLACE FUNCTION learning.unit_progress(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(session_id uuid, unit_id uuid, covered bigint, answered bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with s as (
    select id, question_ids, answers from learning.quiz_sessions
    where user_id = (select learning.effective_user(p_user)) and subject_id = p_subject and finished = false
  ),
  sq as (
    select s.id as session_id, q.unit_id,
      (jsonb_typeof(s.answers -> q.id::text -> 'selectedOrds') = 'array' and s.answers -> q.id::text -> 'selectedOrds' <> '[]'::jsonb)
        or (s.answers -> q.id::text ->> 'selectedOrd') is not null as answered
    from s cross join unnest(s.question_ids) as u(qid)
    join catalog.questions q on q.id = u.qid and q.kind = 'normal'
  )
  select session_id, unit_id, count(*), count(*) filter (where answered) from sq group by session_id, unit_id
$function$;
