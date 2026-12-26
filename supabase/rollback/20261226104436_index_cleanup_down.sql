-- 되돌리기(수동 실행): 인덱스 정리 (20261226104436_index_cleanup).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261226104436_index_cleanup_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261226104436
-- 순서: 이 파일보다 뒤 타임스탬프의 롤백을 먼저 실행한다(지금은 없음).
-- 앱 먼저: 이 조각은 앱(TS)을 바꾸지 않는다. 앱을 되돌릴 필요 없다.
-- 잃는 것: 데이터는 잃지 않는다. 더한 외래 키 인덱스 5개가 빠지면 단원·문항 삭제가 다시 자식 표 전체를 훑는다.
-- 되살리는 attempts_user_idx 는 처음 정의(20261108000000_init.sql)와 같다.

begin;
set local lock_timeout = '5s';

create index if not exists attempts_user_idx on learning.attempts (user_id, question_id, created_at desc);

drop index if exists learning.question_notes_question_idx;
drop index if exists learning.question_marks_question_idx;
drop index if exists learning.attempts_question_idx;
drop index if exists knowledge.source_chunks_unit_idx;
drop index if exists catalog.questions_unit_idx;

commit;
