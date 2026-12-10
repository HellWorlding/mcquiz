-- 사용자 생성 30/40: 개인 과목 소유자가 자기 자료(knowledge.sources)·조각(knowledge.chunks)을 넣고 지운다.
-- 관리자 전용 쓰기 정책("sources: admin write"·"chunks: admin write")은 그대로다 — 개인 과목은 거기서 이미 제외돼 있다(UG1).
-- 소유자 정책은 삽입·삭제만 둔다(수정 없음: 고치려면 지우고 다시 넣는다). 임베딩 갱신은 서버(service_role) 몫이다.
-- 공개·제한 과목에는 일반 회원이 쓸 수 없다: 소유 확인이 owned_personal_subject_ids() 한 곳이다.
-- 상한은 트리거로 DB 에서 막는다(개인 과목 행에만 적용): 자료 1건 글자 200만(UG11), 사용자당 자료 30건·글자 600만, 조각 1개 4000자(chunkText 최대 2000),
--   사용자당 조각 글자 합 1200만(겹침 여유)·조각 행 6000개, 빈 본문 거부, 자료 title 200자·url 2000자·조각 heading 500자. 상한값은 팀장 결정 전 잠정치다. 초과하면 raise P0001 '<코드>'.

-- 호출자가 소유한 개인 과목 id 집합. definer 라 호출자 RLS 와 무관하게 판정한다(쿼리당 1회 평가: in (select …))
create function knowledge.owned_personal_subject_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from catalog.subjects s where s.visibility = 'personal' and s.owner_id = (select auth.uid())
$$;
revoke all on function knowledge.owned_personal_subject_ids() from public, anon;
grant execute on function knowledge.owned_personal_subject_ids() to authenticated;

-- 자료: 소유자 삽입(단원 없이)·삭제
create policy "sources: owner insert" on knowledge.sources for insert to authenticated
  with check (subject_id in (select knowledge.owned_personal_subject_ids()) and unit_id is null);
create policy "sources: owner delete" on knowledge.sources for delete to authenticated
  using (subject_id in (select knowledge.owned_personal_subject_ids()));

-- 조각: 소유자 삽입(자기 개인 과목의 자기 자료에만)·삭제. 자료 삭제 때는 on delete cascade 로 함께 지워진다
create policy "chunks: owner insert" on knowledge.chunks for insert to authenticated
  with check (
    subject_id in (select knowledge.owned_personal_subject_ids()) and unit_id is null
    and embedding is null and embedding_model is null and embedded_at is null -- 임베딩은 service_role 만 채운다
    and source_id in (select src.id from knowledge.sources src where src.subject_id = knowledge.chunks.subject_id)
  );
create policy "chunks: owner delete" on knowledge.chunks for delete to authenticated
  using (subject_id in (select knowledge.owned_personal_subject_ids()));

-- 상한(문장 단위 트리거: 삽입 묶음마다 한 번). 소유자별 잠금으로 동시 삽입을 한 줄로 세운다
create function knowledge.enforce_personal_source_limits()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
  c_one constant int := 2000000;
  c_count constant int := 30;
  c_total constant int := 6000000;
begin
  for r in
    select distinct s.owner_id from new_rows n join catalog.subjects s on s.id = n.subject_id where s.visibility = 'personal'
  loop
    perform pg_advisory_xact_lock(hashtextextended('personal_sources:' || r.owner_id::text, 0));
    if exists (select 1 from new_rows n join catalog.subjects s on s.id = n.subject_id
               where s.owner_id = r.owner_id and s.visibility = 'personal' and char_length(n.content) > c_one) then
      raise exception 'personal_source_too_large' using errcode = 'P0001';
    end if;
    if exists (select 1 from new_rows n join catalog.subjects s on s.id = n.subject_id
               where s.owner_id = r.owner_id and s.visibility = 'personal' and btrim(n.content) = '') then
      raise exception 'personal_source_empty' using errcode = 'P0001';
    end if;
    if exists (select 1 from new_rows n join catalog.subjects s on s.id = n.subject_id
               where s.owner_id = r.owner_id and s.visibility = 'personal'
                 and (char_length(n.title) > 200 or char_length(coalesce(n.url, '')) > 2000)) then
      raise exception 'personal_source_meta_too_large' using errcode = 'P0001';
    end if;
    if (select count(*) from knowledge.sources x join catalog.subjects s on s.id = x.subject_id
        where s.owner_id = r.owner_id and s.visibility = 'personal') > c_count then
      raise exception 'personal_source_count_limit' using errcode = 'P0001';
    end if;
    if (select coalesce(sum(char_length(x.content)), 0) from knowledge.sources x join catalog.subjects s on s.id = x.subject_id
        where s.owner_id = r.owner_id and s.visibility = 'personal') > c_total then
      raise exception 'personal_source_chars_limit' using errcode = 'P0001';
    end if;
  end loop;
  return null;
end $$;
revoke all on function knowledge.enforce_personal_source_limits() from public, anon, authenticated;
create trigger sources_personal_limits after insert on knowledge.sources
  referencing new table as new_rows for each statement execute function knowledge.enforce_personal_source_limits();

create function knowledge.enforce_personal_chunk_limits()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
  c_one constant int := 4000;
  c_total constant int := 12000000;
  c_rows constant int := 6000;
begin
  for r in
    select distinct s.owner_id from new_rows n join catalog.subjects s on s.id = n.subject_id where s.visibility = 'personal'
  loop
    perform pg_advisory_xact_lock(hashtextextended('personal_sources:' || r.owner_id::text, 0));
    if exists (select 1 from new_rows n join catalog.subjects s on s.id = n.subject_id
               where s.owner_id = r.owner_id and s.visibility = 'personal' and char_length(n.content) > c_one) then
      raise exception 'personal_chunk_too_large' using errcode = 'P0001';
    end if;
    if exists (select 1 from new_rows n join catalog.subjects s on s.id = n.subject_id
               where s.owner_id = r.owner_id and s.visibility = 'personal' and btrim(n.content) = '') then
      raise exception 'personal_chunk_empty' using errcode = 'P0001';
    end if;
    if exists (select 1 from new_rows n join catalog.subjects s on s.id = n.subject_id
               where s.owner_id = r.owner_id and s.visibility = 'personal' and char_length(coalesce(n.heading, '')) > 500) then
      raise exception 'personal_chunk_meta_too_large' using errcode = 'P0001';
    end if;
    if (select count(*) from knowledge.chunks x join catalog.subjects s on s.id = x.subject_id
        where s.owner_id = r.owner_id and s.visibility = 'personal') > c_rows then
      raise exception 'personal_chunk_count_limit' using errcode = 'P0001';
    end if;
    if (select coalesce(sum(char_length(x.content)), 0) from knowledge.chunks x join catalog.subjects s on s.id = x.subject_id
        where s.owner_id = r.owner_id and s.visibility = 'personal') > c_total then
      raise exception 'personal_chunk_chars_limit' using errcode = 'P0001';
    end if;
  end loop;
  return null;
end $$;
revoke all on function knowledge.enforce_personal_chunk_limits() from public, anon, authenticated;
create trigger chunks_personal_limits after insert on knowledge.chunks
  referencing new table as new_rows for each statement execute function knowledge.enforce_personal_chunk_limits();
