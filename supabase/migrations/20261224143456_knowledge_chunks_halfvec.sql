-- 임베딩 열을 vector(3072)(float4, 행당 약 12KB) → halfvec(3072)(float2, 약 6KB) 로 바꿔 용량을 줄인다.
-- 검색 함수와 HNSW 인덱스는 이미 halfvec 로 캐스팅해 쓰고 있어 검색 결과(순위)는 같다.
-- p_embedding 인자는 vector(3072) 그대로 둔다(앱이 보내는 값·TS 호출부 불변).
-- 배포 중 표 재작성과 HNSW 재생성 동안 검색·챗봇이 느리거나 멈출 수 있다.
-- 열을 참조하는 정책(chunks: owner insert)은 타입 변경 전에 지우고 다시 만든다.

drop policy "chunks: owner insert" on knowledge.chunks;
-- HNSW 재생성(약 1만 행·80MB)이 기본 32MB 에서는 디스크로 넘쳐 오래 걸린다. 이 트랜잭션 안에서만 늘린다
set local maintenance_work_mem = '128MB'; -- 무료 nano(메모리 0.5GB)라 크게 잡지 않는다

drop index if exists knowledge.source_chunks_embedding_idx;

alter table knowledge.chunks
  alter column embedding type extensions.halfvec(3072) using embedding::extensions.halfvec(3072);

create index source_chunks_embedding_idx on knowledge.chunks
  using hnsw (embedding extensions.halfvec_cosine_ops);

create policy "chunks: owner insert" on knowledge.chunks for insert to authenticated
  with check (
    subject_id in (select knowledge.owned_personal_subject_ids()) and unit_id is null
    and embedding is null and embedding_model is null and embedded_at is null -- 임베딩은 service_role 만 채운다
    and source_id in (select src.id from knowledge.sources src where src.subject_id = knowledge.chunks.subject_id)
  );

-- 열이 halfvec 이므로 캐스팅 없이 인덱스를 탄다(시그니처 동일 → 권한 유지)
create or replace function knowledge.match_chunks(
  p_subject uuid, p_embedding extensions.vector(3072) default null, p_tokens text[] default null, p_unit_ids uuid[] default null, p_limit int default 8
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
      select c.id, c.embedding <=> p_embedding::extensions.halfvec(3072) as dist
      from knowledge.chunks c
      where p_embedding is not null and c.subject_id = p_subject and c.embedding is not null
        and (p_unit_ids is null or c.unit_id = any(p_unit_ids))
      order by c.embedding <=> p_embedding::extensions.halfvec(3072)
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
