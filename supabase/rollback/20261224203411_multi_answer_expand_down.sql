-- 되돌리기(수동 실행): 복수 정답 1/12 확장 마이그레이션.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261224203411_multi_answer_expand_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261224203411
-- 순서: 복수 정답의 뒤 조각(2~12) 롤백을 모두 먼저 실행한 뒤 마지막에 이것을 실행한다.
--       뒤 조각의 함수가 새 표·열을 읽고 쓰므로, 이것만 먼저 되돌리면 그 함수들이 깨진다.
-- 잃는 것: 정답이 2개 이상인 문항의 정답(옛 열 correct_choice 에는 null 로 남아 있다)과 2개 이상 고른 풀이·답안의 선지.
--          단일 정답·단일 선택 값은 옛 열에 그대로 있으므로 잃지 않는다.
begin;
drop trigger if exists exam_answers_sync_choices on learning.exam_answers;
drop trigger if exists attempts_sync_choices on learning.attempts;
drop trigger if exists choices_sync_correct on catalog.choices;
drop trigger if exists questions_sync_choices on catalog.questions;
drop function if exists learning.sync_exam_answer_choices_from_selected_ord();
drop function if exists learning.sync_attempt_choices_from_selected_ord();
drop function if exists catalog.sync_choices_from_correct_choice();
drop table if exists learning.exam_answer_choices;
drop table if exists learning.attempt_choices;
alter table catalog.choices drop column if exists is_correct;
commit;
