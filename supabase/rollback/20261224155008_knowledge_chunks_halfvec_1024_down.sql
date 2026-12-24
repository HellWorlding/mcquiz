-- 되돌리기: 임베딩을 3072차원 halfvec 로. 수동 실행용. 값은 비우므로 되돌린 뒤 EMBEDDING_DIMS=3072 앱을 배포하고 sources embed --force 로 다시 채운다.
set local max_parallel_maintenance_workers = 0;
drop policy "chunks: owner insert" on knowledge.chunks;
drop index if exists knowledge.source_chunks_embedding_idx;
alter table knowledge.chunks alter column embedding type extensions.halfvec(3072) using null;
update knowledge.chunks set embedding_model = null, embedded_at = null where embedding_model is not null or embedded_at is not null;
create index source_chunks_embedding_idx on knowledge.chunks using hnsw (embedding extensions.halfvec_cosine_ops);
create policy "chunks: owner insert" on knowledge.chunks for insert to authenticated
  with check (
    subject_id in (select knowledge.owned_personal_subject_ids()) and unit_id is null
    and embedding is null and embedding_model is null and embedded_at is null
    and source_id in (select src.id from knowledge.sources src where src.subject_id = knowledge.chunks.subject_id)
  );
-- match_chunks 는 20261224143456 의 정의(halfvec(3072))를 다시 실행한다.
