-- 개인 과목(PersonalSubject): 사용자가 자기 문항을 모아 두는 과목. 소유자만 읽는다(관리자도 0행).
-- 만들기는 catalog.ensure_personal_subject 로만 한다. 기존 과목(public/restricted) 동작은 그대로.

-- 1. 스키마
alter table catalog.subjects drop constraint subjects_visibility_check;
alter table catalog.subjects add constraint subjects_visibility_check check (visibility in ('public', 'restricted', 'personal'));
alter table catalog.subjects add column owner_id uuid references access.profiles(id) on delete cascade;
alter table catalog.subjects add constraint subjects_personal_owner_check check ((visibility = 'personal') = (owner_id is not null));
create index subjects_owner_id_idx on catalog.subjects (owner_id);

-- 원 과목: 개인 과목이 어느 과목에서 파생됐는지 id 로 추적한다(이름은 표시용)
alter table catalog.subjects add column base_subject_id uuid references catalog.subjects(id) on delete set null;
alter table catalog.subjects add constraint subjects_base_personal_check check (visibility = 'personal' or base_subject_id is null);
create unique index subjects_owner_base_key on catalog.subjects (owner_id, base_subject_id) where visibility = 'personal';

-- 이름 unique: 전역은 personal 제외(개인 과목 이름은 표시용이라 unique 없음)
alter table catalog.subjects drop constraint subjects_name_key;
create unique index subjects_name_global_key on catalog.subjects (name) where visibility <> 'personal';

comment on column catalog.subjects.base_subject_id is '개인 과목의 원 과목(id 추적). 원 과목이 지워지면 null';
comment on column catalog.subjects.owner_id is '개인 과목(visibility=personal)의 소유자. 그 외 과목은 null';

-- 2. 읽기 함수: 관리자 가지에서 personal 제외, 소유자 가지 추가
create or replace function access.readable_subject_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from catalog.subjects s
  where ((select access.is_admin()) and s.visibility <> 'personal')
     or (s.visibility = 'public' and (select auth.uid()) is not null)
     or (s.visibility <> 'personal' and exists (select 1 from access.subject_members m where m.subject_id = s.id and m.user_id = (select auth.uid())))
     or (s.visibility = 'personal' and s.owner_id = (select auth.uid()))
$$;

-- 3. 정책: 관리자 쓰기 정책(for all, 읽기 포함)에서도 personal 제외. 사용자 직접 쓰기 정책은 원래 없다(함수로만).
alter policy "subjects: admin write" on catalog.subjects
  using ((select access.is_admin()) and visibility <> 'personal')
  with check ((select access.is_admin()) and visibility <> 'personal');

-- 3b. 관리자 관리 가능 과목 집합: 관리자 + personal 아닌 과목. 관리자 쓰기 정책(멤버·단원·문항·선지·세트·묶음·자료·조각·파일)이 모두 이 집합을 쓴다.
-- definer 라서 호출자 RLS 와 무관하게 판정한다(정책 안에서 subjects 를 직접 읽으면 관리자에게 personal 이 안 보여 뚫린다).
create function access.admin_manageable_subject_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from catalog.subjects s where (select access.is_admin()) and s.visibility <> 'personal'
$$;
revoke all on function access.admin_manageable_subject_ids() from public, anon;
grant execute on function access.admin_manageable_subject_ids() to authenticated;

alter policy "members: admin write" on access.subject_members
  using (subject_id in (select access.admin_manageable_subject_ids()))
  with check (subject_id in (select access.admin_manageable_subject_ids()));

alter policy "units: admin write" on catalog.units
  using (subject_id in (select access.admin_manageable_subject_ids())) with check (subject_id in (select access.admin_manageable_subject_ids()));
alter policy "questions: admin write" on catalog.questions
  using (subject_id in (select access.admin_manageable_subject_ids())) with check (subject_id in (select access.admin_manageable_subject_ids()));
alter policy "sets: admin write" on catalog.question_sets
  using (subject_id in (select access.admin_manageable_subject_ids())) with check (subject_id in (select access.admin_manageable_subject_ids()));
alter policy "choices: admin write" on catalog.choices
  using (question_id in (select q.id from catalog.questions q where q.subject_id in (select access.admin_manageable_subject_ids())))
  with check (question_id in (select q.id from catalog.questions q where q.subject_id in (select access.admin_manageable_subject_ids())));
alter policy "sources: admin write" on knowledge.sources
  using (subject_id in (select access.admin_manageable_subject_ids())) with check (subject_id in (select access.admin_manageable_subject_ids()));
alter policy "chunks: admin write" on knowledge.chunks
  using (subject_id in (select access.admin_manageable_subject_ids())) with check (subject_id in (select access.admin_manageable_subject_ids()));
alter policy "files: admin write" on knowledge.files
  using (subject_id in (select access.admin_manageable_subject_ids())) with check (subject_id in (select access.admin_manageable_subject_ids()));

-- 묶음: 관리자 가지를 집합으로. collection_items 는 can_edit_collection 경유.
alter policy "collections: insert" on catalog.collections
  with check (created_by = (select auth.uid()) and subject_id in (select access.readable_subject_ids()) and (scope = 'private' or subject_id in (select access.admin_manageable_subject_ids())));
alter policy "collections: update own or admin" on catalog.collections
  using (created_by = (select auth.uid()) or subject_id in (select access.admin_manageable_subject_ids()))
  with check (
    subject_id in (select access.admin_manageable_subject_ids())
    or (created_by = (select auth.uid())
        and (scope = 'private' or subject_id not in (select s.id from catalog.subjects s where s.visibility = 'personal')))
  );
alter policy "collections: delete own or admin" on catalog.collections
  using (created_by = (select auth.uid()) or subject_id in (select access.admin_manageable_subject_ids()));
create or replace function catalog.can_edit_collection(cid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from catalog.collections c
    where c.id = cid
      and (c.created_by = (select auth.uid()) or c.subject_id in (select access.admin_manageable_subject_ids()))
  )
$$;

-- 4. 만들기 함수
create function catalog.ensure_personal_subject(p_base uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_base_name text;
  v_base_vis text;
  v_name text;
  v_id uuid;
  v_limit constant int := 20;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_base is null or not exists (select 1 from access.readable_subject_ids() r where r = p_base) then
    raise exception 'subject_not_readable' using errcode = '42501';
  end if;
  select s.name, s.visibility into v_base_name, v_base_vis from catalog.subjects s where s.id = p_base;
  if v_base_vis = 'personal' then
    raise exception 'base_is_personal' using errcode = 'P0001';
  end if;
  v_name := '내 문항 · ' || v_base_name;

  perform pg_advisory_xact_lock(hashtextextended('personal_subject:' || v_uid::text, 0));

  select s.id into v_id from catalog.subjects s
  where s.owner_id = v_uid and s.visibility = 'personal' and s.base_subject_id = p_base;
  if v_id is not null then
    return v_id;
  end if;

  if (select count(*) from catalog.subjects s where s.owner_id = v_uid and s.visibility = 'personal') >= v_limit then
    raise exception 'personal_subject_limit' using errcode = 'P0001';
  end if;

  insert into catalog.subjects (name, visibility, owner_id, base_subject_id, exam_only)
  values (v_name, 'personal', v_uid, p_base, false)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function catalog.ensure_personal_subject(uuid) from public, anon, service_role;
grant execute on function catalog.ensure_personal_subject(uuid) to authenticated;

-- 5. 반입 가드 (본문은 20261130020000 의 정의 + 검사 한 블록)
create or replace function catalog.apply_import(p_payload text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v jsonb;
  v_subject uuid;
  v_set jsonb;
  v_set_id uuid;
  v_q jsonb;
  v_c jsonb;
  v_qid uuid;
  v_n int;
  v_i int;
  v_ords int[];
  v_inserted int := 0;
  v_updated int := 0;
begin
  if not ((select access.is_admin()) or current_user = 'service_role') then
    raise exception '관리자만 문항을 넣을 수 있습니다' using errcode = '42501';
  end if;

  begin
    v := convert_from(decode(p_payload, 'base64'), 'UTF8')::jsonb;
  exception when others then
    raise exception '반입 봉투를 읽지 못했습니다 (base64·UTF-8·JSON 이 아님): %', sqlerrm using errcode = '22023';
  end;

  if jsonb_typeof(v) <> 'object' or v->>'subject_id' is null then
    raise exception '반입 봉투에 subject_id 가 없습니다' using errcode = '22023';
  end if;
  v_subject := (v->>'subject_id')::uuid;
  -- 개인 과목에는 관리자 반입 불가(UG4). 관리자는 집합 밖이면, service_role 은 행을 직접 보고 거부한다
  if (current_user <> 'service_role' and v_subject not in (select access.admin_manageable_subject_ids()))
     or exists (select 1 from catalog.subjects s where s.id = v_subject and s.visibility = 'personal') then
    raise exception 'personal_subject_not_allowed' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(v->'inserts', '[]')) <> 'array' or jsonb_typeof(coalesce(v->'updates', '[]')) <> 'array' then
    raise exception 'inserts / updates 는 배열이어야 합니다' using errcode = '22023';
  end if;

  -- 최소 검증 (M5): 앱의 validateQuestions 를 건너뛰고 함수를 직접 부르는 호출에 대비
  v_i := 0;
  for v_q in select * from jsonb_array_elements(coalesce(v->'inserts', '[]') || coalesce(v->'updates', '[]')) loop
    v_i := v_i + 1;
    if coalesce(btrim(v_q->>'prompt'), '') = '' then
      raise exception '문항 %: 질문이 비어 있음', v_i using errcode = '22023';
    end if;
    if jsonb_typeof(v_q->'choices') is distinct from 'array' then
      raise exception '문항 %: choices 가 배열이 아님', v_i using errcode = '22023';
    end if;
    v_n := jsonb_array_length(v_q->'choices');
    if v_n not in (4, 5) then
      raise exception '문항 %: 선지가 %개 (4개 또는 5개여야 함)', v_i, v_n using errcode = '22023';
    end if;
    select array_agg((c->>'ord')::int order by (c->>'ord')::int) into v_ords from jsonb_array_elements(v_q->'choices') c;
    if v_ords is distinct from (select array_agg(g order by g) from generate_series(1, v_n) g) then
      raise exception '문항 %: 선지 ord 는 1..% 이어야 함', v_i, v_n using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(v_q->'choices') c where coalesce(btrim(c->>'text'), '') = '') then
      raise exception '문항 %: 빈 선지가 있음', v_i using errcode = '22023';
    end if;
    if coalesce(nullif(v_q->>'format', ''), 'markdown') not in ('markdown', 'plain') then
      raise exception '문항 %: format 은 markdown 또는 plain 이어야 함 (%)', v_i, v_q->>'format' using errcode = '22023';
    end if;
    if v_q->>'correct_choice' is not null and ((v_q->>'correct_choice')::int < 1 or (v_q->>'correct_choice')::int > v_n) then
      raise exception '문항 %: 정답 번호 % 가 선지 범위를 벗어남', v_i, v_q->>'correct_choice' using errcode = '22023';
    end if;
  end loop;

  -- 세트: 지정한 세트 또는 새 문항이 있을 때만 새로 만든다
  v_set := coalesce(v->'set', '{}');
  v_set_id := nullif(v_set->>'id', '')::uuid;
  if v_set_id is not null and not exists (select 1 from catalog.question_sets qs where qs.id = v_set_id and qs.subject_id = v_subject) then
    raise exception 'set_not_in_subject' using errcode = '22023';
  end if;
  if v_set_id is null and jsonb_array_length(coalesce(v->'inserts', '[]')) > 0 then
    if coalesce(btrim(v_set->>'title'), '') = '' then
      raise exception '세트 이름이 없습니다' using errcode = '22023';
    end if;
    insert into catalog.question_sets (subject_id, title, source_filename, created_by)
    values (v_subject, v_set->>'title', v_set->>'source_filename', nullif(v_set->>'created_by', '')::uuid)
    returning id into v_set_id;
  end if;

  -- 새 문항
  for v_q in select * from jsonb_array_elements(coalesce(v->'inserts', '[]')) loop
    insert into catalog.questions (
      set_id, subject_id, unit_id, unit_confidence, ord, prompt, choice_count, correct_choice, explanation, hint,
      tags, points, topic, difficulty, trap_types, source_quote, source_page, needs_review, format
    ) values (
      v_set_id, v_subject, (v_q->>'unit_id')::uuid, (v_q->>'unit_confidence')::numeric, coalesce((v_q->>'ord')::int, 0),
      v_q->>'prompt', jsonb_array_length(v_q->'choices'), (v_q->>'correct_choice')::int, v_q->>'explanation', v_q->>'hint',
      coalesce(array(select jsonb_array_elements_text(coalesce(v_q->'tags', '[]'))), '{}'), (v_q->>'points')::numeric,
      v_q->>'topic', v_q->>'difficulty',
      coalesce(array(select jsonb_array_elements_text(coalesce(v_q->'trap_types', '[]'))), '{}'),
      v_q->>'source_quote', (v_q->>'source_page')::int,
      coalesce((v_q->>'needs_review')::boolean, false) or v_q->>'correct_choice' is null,
      coalesce(nullif(v_q->>'format', ''), 'markdown')
    ) returning id into v_qid;
    insert into catalog.choices (question_id, ord, text, explanation)
    select v_qid, (c->>'ord')::int, c->>'text', c->>'explanation' from jsonb_array_elements(v_q->'choices') c;
    v_inserted := v_inserted + 1;
  end loop;

  -- 덮어쓰기: 질문·메타·선지를 바꾸고 세트·번호(ord)는 그대로 둔다
  for v_q in select * from jsonb_array_elements(coalesce(v->'updates', '[]')) loop
    v_qid := (v_q->>'id')::uuid;
    update catalog.questions q set
      subject_id = v_subject,
      unit_id = (v_q->>'unit_id')::uuid,
      unit_confidence = (v_q->>'unit_confidence')::numeric,
      prompt = v_q->>'prompt',
      choice_count = jsonb_array_length(v_q->'choices'),
      correct_choice = (v_q->>'correct_choice')::int,
      explanation = v_q->>'explanation',
      -- 선택 열: 키가 없으면 기존 값 유지, 키가 있으면 그 값 (null 이면 지움) — "보낸 것만 바꾼다" (C10, D-023)
      hint = case when v_q ? 'hint' then v_q->>'hint' else q.hint end,
      tags = case when v_q ? 'tags' then coalesce(array(select jsonb_array_elements_text(coalesce(nullif(v_q->'tags', 'null'::jsonb), '[]'))), '{}') else q.tags end,
      points = case when v_q ? 'points' then (v_q->>'points')::numeric else q.points end,
      topic = case when v_q ? 'topic' then v_q->>'topic' else q.topic end,
      difficulty = case when v_q ? 'difficulty' then v_q->>'difficulty' else q.difficulty end,
      trap_types = case when v_q ? 'trap_types' then coalesce(array(select jsonb_array_elements_text(coalesce(nullif(v_q->'trap_types', 'null'::jsonb), '[]'))), '{}') else q.trap_types end,
      source_quote = case when v_q ? 'source_quote' then v_q->>'source_quote' else q.source_quote end,
      source_page = case when v_q ? 'source_page' then (v_q->>'source_page')::int else q.source_page end,
      needs_review = coalesce((v_q->>'needs_review')::boolean, false) or v_q->>'correct_choice' is null,
      format = coalesce(nullif(v_q->>'format', ''), q.format)
    where id = v_qid and subject_id = v_subject;
    if not found then
      raise exception '덮어쓸 문항 % 을(를) 이 과목에서 찾을 수 없습니다', v_qid using errcode = 'P0002';
    end if;
    delete from catalog.choices where question_id = v_qid;
    insert into catalog.choices (question_id, ord, text, explanation)
    select v_qid, (c->>'ord')::int, c->>'text', c->>'explanation' from jsonb_array_elements(v_q->'choices') c;
    v_updated := v_updated + 1;
    if v_set_id is null then
      select q.set_id into v_set_id from catalog.questions q where q.id = v_qid;
    end if;
  end loop;

  return jsonb_build_object('set_id', v_set_id, 'inserted', v_inserted, 'updated', v_updated);
end;
$$;

