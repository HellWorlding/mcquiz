-- 롤백: 20261210013044_authoring_job_steps — 단계·개념 표와 함수 7개를 지운다(단계·개념 데이터가 사라진다). admit_job 은 바뀌지 않았다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261210013044_authoring_job_steps_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261210013044 --linked`(캡틴 실행)
drop function if exists authoring.reap_my_stale_jobs();
drop function if exists authoring.reap_stale_jobs(uuid, int);
drop function if exists authoring.requeue_step(uuid);
drop function if exists authoring.complete_step(uuid, uuid, text, text, jsonb);
drop function if exists authoring.acquire_step(uuid, uuid, int);
drop function if exists authoring.enqueue_step(uuid, text, uuid, timestamptz);
drop function if exists authoring.add_concept(uuid, text, jsonb, uuid[], numeric, int, jsonb, uuid);
drop table if exists authoring.job_steps;
drop table if exists authoring.concepts;
