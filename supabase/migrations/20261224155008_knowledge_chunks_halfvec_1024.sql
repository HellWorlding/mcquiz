-- 임베딩을 3072차원 vector → 1024차원 halfvec 로 줄인다 (행당 약 12KB → 2KB, 무료 500MB 한도 여유).
-- text-embedding-3 은 dimensions=1024 를 지원한다. 3072 앞 1024 를 잘라 정규화한 값과 같다.
-- 기존 값은 차원이 달라 쓸 수 없으므로 비우고, 배포 뒤 sources embed 로 다시 채운다(그동안은 키워드 검색으로 돈다: hasEmbeddings=false).
-- 20261224143456(halfvec 3072)은 운영에서 공유 메모리 부족으로 실패해 이력만 "적용됨"으로 표시했다. 이 파일이 그 일을 대신한다.
-- nano(메모리 0.5GB)에서 병렬 HNSW 빌드가 공유 메모리를 못 늘려 실패했으므로 병렬을 끄고 메모리는 기본값을 쓴다.
set local max_parallel_maintenance_workers = 0;

drop policy "chunks: owner insert" on knowledge.chunks;
drop index if exists knowledge.source_chunks_embedding_idx;

-- 표 재작성(alter) 전에 지워 죽은 행이 남지 않게 한다
update knowledge.chunks set embedding_model = null, embedded_at = null
  where embedding_model is not null or embedded_at is not null;

alter table knowledge.chunks
  alter column embedding type extensions.halfvec(1024) using null;

create index source_chunks_embedding_idx on knowledge.chunks
  using hnsw (embedding extensions.halfvec_cosine_ops);

create policy "chunks: owner insert" on knowledge.chunks for insert to authenticated
  with check (
    subject_id in (select knowledge.owned_personal_subject_ids()) and unit_id is null
    and embedding is null and embedding_model is null and embedded_at is null -- 임베딩은 service_role 만 채운다
    and source_id in (select src.id from knowledge.sources src where src.subject_id = knowledge.chunks.subject_id)
  );

-- 함수 인자의 차원(typmod)은 시그니처에 들어가지 않으므로 create or replace 로 권한이 유지된다.
-- 3072 벡터가 들어오면 halfvec(1024) 캐스팅에서 오류가 난다(옛 앱은 오류를 잡아 빈 결과).
create or replace function knowledge.match_chunks(
  p_subject uuid, p_embedding extensions.vector(1024) default null, p_tokens text[] default null, p_unit_ids uuid[] default null, p_limit int default 8
)
returns table (
  chunk_id uuid, source_id uuid, unit_id uuid, page int, ord int, heading text, content text,
  kind text, source_title text, source_url text, unit_no int, score real, vec_rank int, kw_rank int
)
language sql stable
set search_path = extensions
set hnsw.ef_search = 120
set hnsw.iterative_scan = relaxed_order
as $$
  with vec as (
    select v.id, row_number() over (order by v.dist) as r
    from (
      select c.id, c.embedding <=> p_embedding::extensions.halfvec(1024) as dist
      from knowledge.chunks c
      where p_embedding is not null and c.subject_id = p_subject and c.embedding is not null
        and (p_unit_ids is null or c.unit_id = any(p_unit_ids))
      order by c.embedding <=> p_embedding::extensions.halfvec(1024)
      limit greatest(p_limit * 4, 20)
    ) v
  ),
  toks as (
    select distinct t from unnest(coalesce(p_tokens, '{}'::text[])) as t where length(t) >= 2 and t ~ '^[[:alnum:]가-힣]+$'
  ),
  q as (select case when count(*) > 0 then to_tsquery('simple', string_agg(t || ':*', ' | ')) end as tsq from toks),
  kw as (
    select k.id, row_number() over (order by k.rank desc) as r
    from (
      select c.id, ts_rank_cd(c.tsv, q.tsq) as rank
      from knowledge.chunks c, q
      where q.tsq is not null and c.subject_id = p_subject
        and (p_unit_ids is null or c.unit_id = any(p_unit_ids))
        and c.tsv @@ q.tsq
      order by ts_rank_cd(c.tsv, q.tsq) desc
      limit greatest(p_limit * 4, 20)
    ) k
  ),
  fused as (
    select coalesce(v.id, k.id) as id,
           (coalesce(1.0 / (60 + v.r), 0) + coalesce(1.0 / (60 + k.r), 0))::real as score,
           v.r::int as vec_rank, k.r::int as kw_rank
    from vec v full outer join kw k on k.id = v.id
  )
  select c.id, c.source_id, c.unit_id, c.page, c.ord, c.heading, c.content, s.kind, s.title, s.url, u.no, f.score, f.vec_rank, f.kw_rank
  from fused f
  join knowledge.chunks c on c.id = f.id
  join knowledge.sources s on s.id = c.source_id
  left join catalog.units u on u.id = c.unit_id
  order by f.score desc, f.vec_rank nulls last, f.kw_rank nulls last
  limit p_limit
$$;
