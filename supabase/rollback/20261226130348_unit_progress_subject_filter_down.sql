-- 되돌리기(수동 실행): unit_progress 과목 거름 (20261226130348_unit_progress_subject_filter).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261226130348_unit_progress_subject_filter_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261226130348
-- 순서: 이 파일보다 뒤 타임스탬프의 롤백을 먼저 실행한다(지금은 없음).
-- 앱 먼저: 앱(TS)은 이 함수의 반환 모양에 의존하는데 모양이 같으므로 순서 제약이 없다.
-- 잃는 것: 데이터는 잃지 않는다. 결과도 같다. 속도만 예전(전체 문항 순차 스캔)으로 돌아간다.
-- 아래 정의는 20261225030410_multi_answer_record_attempt.sql 의 것을 그대로 옮긴 것이다.
begin;
set local lock_timeout = '5s';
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
commit;
