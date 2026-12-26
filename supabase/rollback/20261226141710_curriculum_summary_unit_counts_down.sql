-- 되돌리기(수동 실행): 키워드 요약 목차의 강별 키워드·★ 수 함수를 지운다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261226141710_curriculum_summary_unit_counts_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261226141710
-- 순서: 앱 코드(목차 화면이 summary_unit_counts 를 부른다)를 먼저 되돌린 뒤 실행한다. 먼저 지우면 로그인 사용자의 목차가 "불러오지 못했습니다" 가 된다.
-- 잃는 것 없음: 표·행·열은 바뀌지 않았다(읽기 함수만).
begin;
set local lock_timeout = '5s';

drop function if exists curriculum.summary_unit_counts(uuid);

commit;
