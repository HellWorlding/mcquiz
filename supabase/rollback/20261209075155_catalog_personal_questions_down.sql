-- 개인 문항 쓰기 되돌리기 (한 트랜잭션).
-- 커밋이 성공한 뒤에만 원격에서 `supabase migration repair --status reverted 20261209075155` 를 실행한다.
-- parent_question_id 를 쓰는 후속 조각(authoring 표의 참조는 별개 열)이 있으면 먼저 되돌린다.
\set ON_ERROR_STOP on
begin;
drop function if exists catalog.delete_unrecorded_questions(uuid[]);
drop function if exists catalog.add_personal_questions(uuid, text, text[], jsonb);
drop function if exists catalog.personal_item_problem(jsonb);
drop index if exists catalog.questions_parent_question_idx;
alter table catalog.questions drop column if exists parent_question_id;
commit;
