-- 롤백: 20261202000000_exam_sittings 를 되돌린다. 한 트랜잭션.
-- 주의: 모의고사 응시·답안 기록이 모두 사라진다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261202000000_exam_sittings_down.sql
begin;

drop function if exists learning.exam_submit(uuid, text);
drop function if exists learning.exam_answer(uuid, uuid, int, boolean);
drop function if exists learning.exam_start(uuid, text, text, jsonb, uuid[], int);
drop function if exists learning.exam_finalize(uuid);
drop table if exists learning.exam_answers;
drop table if exists learning.exam_sittings;

commit;
