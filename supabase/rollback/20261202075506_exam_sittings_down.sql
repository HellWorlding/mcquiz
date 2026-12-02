-- 롤백: 20261202075506_exam_sittings 를 되돌린다. 한 트랜잭션.
-- 주의: 모의고사 응시·답안 기록이 모두 사라진다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261202075506_exam_sittings_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261202075506 --linked`(캡틴 실행)
begin;

drop function if exists learning.exam_submit(uuid, text);
drop function if exists learning.exam_answer(uuid, uuid, int, boolean);
drop function if exists learning.exam_start(uuid, text, text, jsonb, uuid[], int);
drop function if exists learning.exam_finalize(uuid);
drop table if exists learning.exam_answers;
drop table if exists learning.exam_sittings;

commit;
