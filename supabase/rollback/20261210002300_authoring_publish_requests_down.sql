-- 롤백: 20261210002300_authoring_publish_requests — 공개 요청 표와 대기 세트 본문 읽기 정책을 지운다(요청 데이터가 사라진다).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261210002300_authoring_publish_requests_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261210002300 --linked`(캡틴 실행)
drop policy if exists "questions: admin read pending publish" on catalog.questions;
drop policy if exists "sets: admin read pending publish" on catalog.question_sets;
drop table if exists authoring.publish_requests;
drop function if exists authoring.pending_publish_set_ids();
drop function if exists authoring.owns_personal_set(uuid);
