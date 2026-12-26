-- 되돌리기(수동 실행): 과목별 문항 수 함수를 지운다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261226130156_catalog_question_counts_by_subject_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261226130156
-- 순서: 앱 코드(catalog subjectRepo.questionCounts → MCP list_subjects)가 이 함수를 부르므로, 먼저 앱을 이 PR 이전으로 되돌린 뒤 실행한다.
-- 잃는 것: 없다(행·열 변화 없음). list_subjects 가 과목마다 단원별 수를 세던 예전 속도로 돌아간다.
begin;
drop function if exists catalog.question_counts_by_subject();
commit;
