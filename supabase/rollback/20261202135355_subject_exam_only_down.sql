-- 롤백: 20261202135355_subject_exam_only 를 되돌린다 — catalog.subjects.exam_only 열 삭제.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261202135355_subject_exam_only_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261202135355 --linked`(캡틴 실행)
alter table catalog.subjects drop column if exists exam_only;
