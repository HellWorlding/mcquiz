-- learning.unit_progress: 세션의 문항을 catalog.questions 와 이을 때 과목으로도 거른다 (q.subject_id = p_subject).
-- 예전 정의는 문항 id 로만 이어 플래너가 전체 문항(운영 약 2만 개)을 순차 스캔했다(2026-12-26 측정).
-- 세션은 과목 하나의 퀴즈라 그 문항은 그 과목 것이다 → 결과는 같고, 과목 인덱스로 그 과목 문항만 읽는다.
-- 최신 정의(20261225030410_multi_answer_record_attempt)를 그대로 옮기고 join 조건 한 줄만 바꿨다. 반환 모양·권한은 그대로.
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
    join catalog.questions q on q.id = u.qid and q.subject_id = p_subject and q.kind = 'normal'
  )
  select session_id, unit_id, count(*), count(*) filter (where answered) from sq group by session_id, unit_id
$function$;
