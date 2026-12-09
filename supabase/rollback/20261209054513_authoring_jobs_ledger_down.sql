-- 롤백: 20261209054513_authoring_jobs_ledger 를 되돌린다 — authoring 표 4개와 스키마를 지운다(작업·원장 데이터가 모두 사라진다).
-- 순서: 이 스키마에 의존하는 뒤 마이그레이션(조각 6 의 한도·접수 함수 등)의 롤백을 먼저 실행한다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261209054513_authoring_jobs_ledger_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261209054513 --linked`(캡틴 실행)
drop table if exists authoring.cost_ledger;
drop table if exists authoring.job_items;
drop table if exists authoring.jobs;
drop table if exists authoring.settings;
drop schema if exists authoring;
