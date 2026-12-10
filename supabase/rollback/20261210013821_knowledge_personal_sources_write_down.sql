-- 롤백: 20261210013821_knowledge_personal_sources_write — 개인 자료 쓰기 정책·상한 트리거·소유 확인 함수를 지운다(자료 데이터는 그대로).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261210013821_knowledge_personal_sources_write_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261210013821 --linked`(캡틴 실행)
drop trigger if exists sources_personal_limits on knowledge.sources;
drop trigger if exists chunks_personal_limits on knowledge.chunks;
drop function if exists knowledge.enforce_personal_source_limits();
drop function if exists knowledge.enforce_personal_chunk_limits();
drop policy if exists "sources: owner insert" on knowledge.sources;
drop policy if exists "sources: owner delete" on knowledge.sources;
drop policy if exists "chunks: owner insert" on knowledge.chunks;
drop policy if exists "chunks: owner delete" on knowledge.chunks;
drop function if exists knowledge.owned_personal_subject_ids();
