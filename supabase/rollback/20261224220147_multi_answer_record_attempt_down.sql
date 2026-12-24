-- 되돌리기(수동 실행): 복수 정답 6/12 풀이 기록. record_attempt 를 지우고, 풀이 update 권한을 표 단위로, unit_progress 를 옛 정의(selectedOrd 판정)로 되돌린다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261224220147_multi_answer_record_attempt_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261224220147
-- 순서: ① 앱을 이 조각 이전 빌드로 먼저 되돌리고 배포를 확인한다 — 이 조각의 앱은 풀이를 record_attempt 로만 기록하므로,
--          DB 를 먼저 내리면 앱을 되돌릴 때까지 풀이 저장이 모두 실패한다(옛 앱은 새 DB 에서도 돈다: 직접 insert + 동기화 트리거).
--       ② 이 파일 → ③ 통계 SQL 전환(20261224213222_multi_answer_stats_semijoin_down.sql) → ④ 확장(20261224203411_multi_answer_expand_down.sql).
-- 잃는 것: 없음(이미 쓴 풀이·고른 선지 행은 남는다). 다만 고른 선지가 2개 이상인 풀이(selected_ord = null)와
--          새 모양(selectedOrds)으로 저장된 진행 문서는 옛 판정으로 "안 푼 것" 이 된다.
-- 아래 unit_progress 는 20261212161745_catalog_check_questions.sql 의 정의를 그대로 복사한 것이다.
begin;
drop function if exists learning.record_attempt(uuid, int[], boolean, int);
-- 풀이 직접 갱신 권한을 표 단위로 되돌린다(옛 상태)
revoke update (confused) on learning.attempts from authenticated;
grant update on learning.attempts to authenticated;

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
    select s.id as session_id, q.unit_id, (s.answers -> q.id::text ->> 'selectedOrd') is not null as answered
    from s cross join unnest(s.question_ids) as u(qid)
    join catalog.questions q on q.id = u.qid and q.kind = 'normal'
  )
  select session_id, unit_id, count(*), count(*) filter (where answered) from sq group by session_id, unit_id
$function$;
commit;
