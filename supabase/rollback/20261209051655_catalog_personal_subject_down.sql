-- 개인 과목 되돌리기 (한 트랜잭션).
-- 실행: psql -v ON_ERROR_STOP=1 -f 이 파일. 하나라도 실패하면 전부 취소된다.
-- 커밋이 성공한 뒤에만 원격에서 `supabase migration repair --status reverted 20261209051655` 를 실행한다.
-- 순서: 이 조각 위에 쌓인 개인 과목 후속 롤백(문항 쓰기·authoring 표 등)을 먼저 실행한 뒤 이 파일.
-- personal 행은 운영자가 먼저 지워 두어야 한다(없으면 아래 확인에서 중단):
--   delete from catalog.subjects where visibility = 'personal';
\set ON_ERROR_STOP on
begin;

-- 1. 생성 경로를 먼저 닫는다
drop function if exists catalog.ensure_personal_subject(uuid);

-- 2. personal 행이 남아 있으면 중단(전체 취소)
do $$
begin
  if exists (select 1 from catalog.subjects where visibility = 'personal') then
    raise exception 'personal rows remain: 먼저 delete from catalog.subjects where visibility = ''personal''';
  end if;
end $$;

-- 3. 복원

-- 반입 함수를 직전 정의(20261130020000)로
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
    where id = v_qid;
    if not found then
      raise exception '덮어쓸 문항 % 을(를) 찾을 수 없습니다', v_qid using errcode = 'P0002';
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


alter policy "members: admin write" on access.subject_members
  using ((select access.is_admin())) with check ((select access.is_admin()));
alter policy "units: admin write" on catalog.units using ((select access.is_admin())) with check ((select access.is_admin()));
alter policy "questions: admin write" on catalog.questions using ((select access.is_admin())) with check ((select access.is_admin()));
alter policy "sets: admin write" on catalog.question_sets using ((select access.is_admin())) with check ((select access.is_admin()));
alter policy "choices: admin write" on catalog.choices using ((select access.is_admin())) with check ((select access.is_admin()));
alter policy "sources: admin write" on knowledge.sources using ((select access.is_admin())) with check ((select access.is_admin()));
alter policy "chunks: admin write" on knowledge.chunks using ((select access.is_admin())) with check ((select access.is_admin()));
alter policy "files: admin write" on knowledge.files using ((select access.is_admin())) with check ((select access.is_admin()));
alter policy "collections: insert" on catalog.collections
  with check (created_by = (select auth.uid()) and subject_id in (select access.readable_subject_ids()) and (scope = 'private' or (select access.is_admin())));
alter policy "collections: update own or admin" on catalog.collections
  using (created_by = (select auth.uid()) or (select access.is_admin())) with check (created_by = (select auth.uid()) or (select access.is_admin()));
alter policy "collections: delete own or admin" on catalog.collections
  using (created_by = (select auth.uid()) or (select access.is_admin()));
create or replace function catalog.can_edit_collection(cid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select access.is_admin())
    or exists (select 1 from catalog.collections c where c.id = cid and c.created_by = (select auth.uid()))
$$;
drop function if exists access.admin_manageable_subject_ids();

create or replace function access.readable_subject_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from catalog.subjects s
  where (select access.is_admin())
     or (s.visibility = 'public' and (select auth.uid()) is not null)
     or exists (select 1 from access.subject_members m where m.subject_id = s.id and m.user_id = (select auth.uid()))
$$;

alter policy "subjects: admin write" on catalog.subjects
  using ((select access.is_admin())) with check ((select access.is_admin()));

drop index if exists catalog.subjects_owner_base_key;
alter table catalog.subjects drop constraint subjects_base_personal_check;
alter table catalog.subjects drop column base_subject_id;
drop index if exists catalog.subjects_name_global_key;
alter table catalog.subjects add constraint subjects_name_key unique (name);
alter table catalog.subjects drop constraint subjects_personal_owner_check;
drop index if exists catalog.subjects_owner_id_idx;
alter table catalog.subjects drop column owner_id;
alter table catalog.subjects drop constraint subjects_visibility_check;
alter table catalog.subjects add constraint subjects_visibility_check check (visibility in ('public', 'restricted'));

commit;
