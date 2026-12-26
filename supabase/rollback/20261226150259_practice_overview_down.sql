-- 되돌리기(수동 실행): 문제 풀기 화면 읽기 모델 함수 (20261226130321_practice_overview).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261226130321_practice_overview_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261226130321
-- 순서: 20261226130348_unit_progress_subject_filter 의 롤백을 먼저 실행한다(뒤 타임스탬프 먼저).
-- 앱 먼저: 문제 풀기 화면(src/app/learn/practice/[id]/page.tsx)이 이 함수를 부른다. 앱을 이 PR 이전으로 되돌린 뒤 함수를 지운다.
--   앱보다 먼저 지우면 그 화면이 오류가 난다.
-- 잃는 것: 데이터는 잃지 않는다(읽기 함수만). 옛 RPC 는 그대로 있으므로 옛 앱은 그대로 돈다.
begin;
set local lock_timeout = '5s';
drop function if exists learning.practice_overview(uuid);
commit;
