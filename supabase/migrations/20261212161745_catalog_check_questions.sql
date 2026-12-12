-- 개념 확인 문항 구분 (학습 모드 8/19).
-- catalog.questions 에 kind('normal'|'check') 와 lesson_id 를 더한다.
--   · normal: 지금까지의 문항. 세트에 속한다(set_id 필수), lesson_id 없음.
--   · check : 레슨 끝의 개념 확인 문항. 세트에 속하지 않는다(set_id null) → 세트 기반 경로
--             (모의고사 고정 시험지, 공개 요청, 세트 목록·세트 지문)에서 저절로 빠진다.
--             lesson_id 는 레슨에서 떼어 낸 뒤(재반입·레슨 삭제)에는 null 일 수 있다.
-- 읽기: 레슨에 붙은 check 문항은 그 레슨을 읽을 수 있을 때만(초안은 편집자만). anon 은 normal 만.
-- 함수: 회독·단원 문항 수·진행률·안 푼 문항·모드 개수는 check 를 뺀다. 통계(question_stats·subject_activity)는
--       그대로 센다(question_stats 는 kind 열을 더 돌려준다). 모의고사 시작은 check 가 든 시험지를 거부한다.
--       문항 반입·개인 문항 추가는 항상 normal 을 만들고 check 를 덮어쓰거나 원본으로 삼지 않는다.
-- 롤백: supabase/rollback/20261212161745_catalog_check_questions_down.sql

-- 1. 열·제약 ---------------------------------------------------------------
-- 문항의 과목과 레슨의 과목이 같도록 (lesson_id, subject_id) 로 건다
alter table curriculum.lessons add constraint lessons_id_subject_key unique (id, subject_id);

alter table catalog.questions
  add column kind text not null default 'normal',
  add column lesson_id uuid,
  alter column set_id drop not null;

alter table catalog.questions
  add constraint questions_kind_check check (kind in ('normal', 'check')),
  add constraint questions_kind_shape_check check (
    (kind = 'normal' and set_id is not null and lesson_id is null)
    or (kind = 'check' and set_id is null)
  ),
  -- 레슨이 지워지면 문항은 남기고(풀이 기록 보존) 레슨에서만 뗀다
  add constraint questions_lesson_fk foreign key (lesson_id, subject_id)
    references curriculum.lessons (id, subject_id) on delete set null (lesson_id);

create index questions_lesson_idx on catalog.questions (lesson_id, ord) where lesson_id is not null;

-- kind 는 만든 뒤 바꾸지 못한다 (풀이 기록·응시 기록의 뜻이 달라진다)
create function catalog.guard_question_kind() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind is distinct from old.kind then
    raise exception 'question_kind_immutable' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function catalog.guard_question_kind() from public, anon, authenticated;
create trigger questions_kind_guard before update of kind on catalog.questions
  for each row execute function catalog.guard_question_kind();

-- 2. 읽기 정책 -------------------------------------------------------------
-- 레슨에 붙은 문항은 그 레슨이 보일 때만 (curriculum.lessons 의 RLS: published 또는 편집자).
-- 하위 질의는 행과 무관해 쿼리당 한 번만 평가되고, check 문항이 없으면 평가되지 않는다.
drop policy "questions: read" on catalog.questions;
create policy "questions: read" on catalog.questions for select to authenticated
  using (
    subject_id in (select access.readable_subject_ids())
    and (lesson_id is null or lesson_id in (select l.id from curriculum.lessons l))
  );

-- anon 은 레슨 표를 읽을 권한이 없다 → 개념 확인 문항은 보이지 않는다
drop policy "questions: anon read public" on catalog.questions;
create policy "questions: anon read public" on catalog.questions for select to anon
  using (kind = 'normal' and subject_id in (select s.id from catalog.subjects s where s.visibility = 'public'));

-- 3. 함수 (최신 정의에 kind 조건만 더했다) ------------------------------------
-- question_stats 는 반환 열(kind)이 늘어 다시 만든다. 나머지는 create or replace (권한 유지)
drop function learning.question_stats(uuid, uuid);

CREATE OR REPLACE FUNCTION catalog.question_counts_by_unit(p_subject uuid)
 RETURNS TABLE(unit_id uuid, n bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select unit_id, count(*) from catalog.questions where subject_id = p_subject and kind = 'normal' group by unit_id
$function$;

CREATE OR REPLACE FUNCTION catalog.mode_overview()
 RETURNS TABLE(mode text, category_id uuid, category_name text, category_sort integer, subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with qn as (select q.subject_id, count(*)::int as n from catalog.questions q where q.kind = 'normal' group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs group by qs.subject_id),
       ln as (select l.subject_id, count(*)::int as n from curriculum.lessons l where l.status = 'published' group by l.subject_id),
       yn as (select y.subject_id, count(*)::int as n from curriculum.summaries y where y.status = 'published' group by y.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n
  from catalog.subjects s
  left join catalog.subjects b on b.id = s.base_subject_id
  left join catalog.categories c on c.id = coalesce(s.category_id, b.category_id)
  left join qn on qn.subject_id = s.id
  left join sn on sn.subject_id = s.id
  left join ln on ln.subject_id = s.id
  left join yn on yn.subject_id = s.id
  cross join lateral (values
    ('practice', coalesce(qn.n, 0), not s.exam_only),
    ('exam', coalesce(sn.n, 0), coalesce(sn.n, 0) > 0),
    ('roadmap', coalesce(ln.n, 0), coalesce(ln.n, 0) > 0),
    ('summary', coalesce(yn.n, 0), coalesce(yn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$function$;

CREATE OR REPLACE FUNCTION catalog.guest_mode_overview()
 RETURNS TABLE(mode text, category_id uuid, category_name text, category_sort integer, subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with pub as (select s.* from catalog.subjects s where s.visibility = 'public'),
       qn as (select q.subject_id, count(*)::int as n from catalog.questions q where q.kind = 'normal' and q.subject_id in (select id from pub) group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs where qs.subject_id in (select id from pub) group by qs.subject_id),
       ln as (select l.subject_id, count(*)::int as n from curriculum.lessons l
              where l.status = 'published' and l.subject_id in (select id from pub) group by l.subject_id),
       yn as (select y.subject_id, count(*)::int as n from curriculum.summaries y
              where y.status = 'published' and y.subject_id in (select id from pub) group by y.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n
  from pub s
  left join catalog.categories c on c.id = s.category_id
  left join qn on qn.subject_id = s.id
  left join sn on sn.subject_id = s.id
  left join ln on ln.subject_id = s.id
  left join yn on yn.subject_id = s.id
  cross join lateral (values
    ('practice', coalesce(qn.n, 0), not s.exam_only),
    ('exam', coalesce(sn.n, 0), coalesce(sn.n, 0) > 0),
    ('roadmap', coalesce(ln.n, 0), coalesce(ln.n, 0) > 0),
    ('summary', coalesce(yn.n, 0), coalesce(yn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$function$;

CREATE OR REPLACE FUNCTION catalog.apply_import(p_payload text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
    where id = v_qid and subject_id = v_subject and kind = 'normal';  -- 개념 확인 문항은 문항 반입으로 덮어쓰지 않는다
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
$function$;

CREATE OR REPLACE FUNCTION catalog.add_personal_questions(p_subject uuid, p_set_title text, p_unit_path text[], p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_limit constant int := 3000;
  v_set_id uuid;
  v_unit_id uuid;
  v_parent uuid;
  v_title text;
  v_no int;
  v_n int;
  v_i int := 0;
  v_item jsonb;
  v_qid uuid;
  v_ord int;
  v_key text;
  v_reason text;
  v_inserted uuid[] := '{}';
  v_skipped jsonb := '[]'::jsonb;
  v_depth int;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_subject is null or not exists (
    select 1 from catalog.subjects s where s.id = p_subject and s.visibility = 'personal' and s.owner_id = v_uid
  ) then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'too_many_items' using errcode = '22023';
  end if;
  if pg_column_size(p_items) > 524288 then
    raise exception 'too_large' using errcode = '22023';
  end if;
  if char_length(coalesce(p_set_title, '')) > 200 then
    raise exception 'set_title_too_long' using errcode = '22023';
  end if;
  if coalesce(btrim(p_set_title), '') = '' then
    raise exception 'set_title_required' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('personal_questions:' || v_uid::text, 0));

  if (select count(*) from catalog.questions q join catalog.subjects s on s.id = q.subject_id
      where s.owner_id = v_uid and s.visibility = 'personal') + jsonb_array_length(p_items) > v_limit then
    raise exception 'personal_question_limit' using errcode = 'P0001';
  end if;

  -- 세트: (과목, 제목)
  select qs.id into v_set_id from catalog.question_sets qs where qs.subject_id = p_subject and qs.title = p_set_title order by qs.created_at limit 1;
  if v_set_id is null then
    insert into catalog.question_sets (subject_id, title, source_filename, created_by)
    values (p_subject, p_set_title, null, v_uid) returning id into v_set_id;
  end if;

  -- 단원 경로(1~2단계). 비어 있으면 단원 없음.
  v_depth := coalesce(cardinality(p_unit_path), 0);
  if v_depth > 2 then
    raise exception 'unit_path_too_deep' using errcode = '22023';
  end if;
  v_parent := null;
  for v_i in 1..v_depth loop
    v_title := btrim(p_unit_path[v_i]);
    if coalesce(v_title, '') = '' or char_length(v_title) > 200 then
      raise exception 'unit_title_empty' using errcode = '22023';
    end if;
    select u.id into v_unit_id from catalog.units u
    where u.subject_id = p_subject and u.parent_id is not distinct from v_parent and u.title = v_title
    order by u.sort limit 1;
    if v_unit_id is null then
      v_no := nullif(substring(v_title from '^\s*(\d{1,6})'), '')::int;
      -- 같은 부모 아래 같은 번호가 이미 있으면 번호 없이 만든다
      if v_no is not null and exists (
        select 1 from catalog.units u where u.subject_id = p_subject and u.parent_id is not distinct from v_parent and u.no = v_no
      ) then
        v_no := null;
      end if;
      insert into catalog.units (subject_id, parent_id, no, title, sort)
      values (p_subject, v_parent, v_no, v_title,
              coalesce(v_no, (select coalesce(max(u.sort), 0) + 1 from catalog.units u where u.subject_id = p_subject and u.parent_id is not distinct from v_parent)))
      returning id into v_unit_id;
    end if;
    v_parent := v_unit_id;
  end loop;
  if v_depth = 0 then
    v_unit_id := null;
  end if;

  select coalesce(max(q.ord), 0) into v_ord from catalog.questions q where q.set_id = v_set_id;

  v_i := -1;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_i := v_i + 1;
    v_reason := null;
    -- 한 항목의 어떤 오류도 그 항목만 invalid 로 만든다(블록 예외 처리가 savepoint 역할)
    begin
      v_reason := catalog.personal_item_problem(v_item);
      if v_reason is null then
        v_parent := nullif(v_item->>'parent_question_id', '')::uuid;
        if v_parent is not null and not exists (
          select 1 from catalog.questions pq where pq.id = v_parent and pq.kind = 'normal' and pq.subject_id in (select access.readable_subject_ids())
        ) then
          v_reason := 'invalid:parent_question_id';
        end if;
      end if;
      if v_reason is null then
        v_key := lower(regexp_replace(btrim(v_item->>'prompt'), '\s+', ' ', 'g'));
        if exists (
          select 1 from catalog.questions q
          where q.subject_id = p_subject and q.kind = 'normal' and lower(regexp_replace(btrim(q.prompt), '\s+', ' ', 'g')) = v_key
        ) then
          v_reason := 'duplicate_prompt';
        end if;
      end if;
      if v_reason is null then
        v_n := jsonb_array_length(v_item->'choices');
        insert into catalog.questions (
          set_id, subject_id, unit_id, ord, prompt, choice_count, correct_choice, explanation, hint,
          tags, difficulty, needs_review, format, parent_question_id
        ) values (
          v_set_id, p_subject, v_unit_id, v_ord + 1, btrim(v_item->>'prompt'), v_n, (v_item->>'correct')::int,
          v_item->>'explanation', v_item->>'hint',
          coalesce(array(select jsonb_array_elements_text(coalesce(nullif(v_item->'tags', 'null'::jsonb), '[]'))), '{}'),
          case (v_item->>'difficulty')::int when 1 then 'easy' when 2 then 'medium' when 3 then 'hard' when 4 then 'very_hard' end,
          false, coalesce(nullif(v_item->>'format', ''), 'markdown'), v_parent
        ) returning id into v_qid;
        insert into catalog.choices (question_id, ord, text, explanation)
        select v_qid, c.ord, c.val->>'text', c.val->>'explanation'
        from jsonb_array_elements(v_item->'choices') with ordinality as c(val, ord);
        v_ord := v_ord + 1;
        v_inserted := v_inserted || v_qid;
      end if;
    exception when others then
      v_reason := 'invalid:error';
    end;
    if v_reason is not null then
      v_skipped := v_skipped || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('index', v_i, 'reason', case when v_reason like 'invalid:%' then 'invalid' else v_reason end, 'field', nullif(substring(v_reason from 'invalid:(.*)'), ''))));
    end if;
  end loop;

  return jsonb_build_object('set_id', v_set_id, 'inserted', to_jsonb(v_inserted), 'skipped', v_skipped);
end $function$;

CREATE OR REPLACE FUNCTION catalog.delete_unrecorded_questions(p_question_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_n int;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_question_ids is null or cardinality(p_question_ids) = 0 then
    return 0;
  end if;
  perform 1 from catalog.questions q
  where q.id = any (p_question_ids)
    and q.subject_id in (select s.id from catalog.subjects s where s.owner_id = v_uid and s.visibility = 'personal')
  order by q.id for update;

  delete from catalog.questions q
  where q.id = any (p_question_ids)
    and q.kind = 'normal'
    and q.subject_id in (select s.id from catalog.subjects s where s.owner_id = v_uid and s.visibility = 'personal')
    and not exists (select 1 from learning.attempts a where a.question_id = q.id)
    and not exists (select 1 from learning.marks m where m.question_id = q.id)
    and not exists (select 1 from learning.notes n where n.question_id = q.id)
    and not exists (select 1 from learning.exam_answers e where e.question_id = q.id)
    and not exists (select 1 from learning.quiz_sessions qs where qs.user_id = v_uid and q.id = any (qs.question_ids))
    and not exists (select 1 from learning.exam_sittings es where es.user_id = v_uid and q.id = any (es.question_ids));
  get diagnostics v_n = row_count;
  return v_n;
end $function$;

CREATE OR REPLACE FUNCTION learning.unit_round_scores(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(unit_id uuid, round_no integer, n bigint, n_correct bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with q as (select id, unit_id from catalog.questions where subject_id = p_subject and kind = 'normal'),
  a as (
    select q.unit_id, a.is_correct, row_number() over (partition by a.question_id order by a.created_at, a.id) as rn
    from q join learning.attempts a on a.question_id = q.id and a.user_id = (select learning.effective_user(p_user))
    where (a.selected_ord is not null or a.is_correct is not null)
  )
  select a.unit_id, a.rn::int, count(*), count(*) filter (where a.is_correct) from a group by a.unit_id, a.rn
$function$;

CREATE OR REPLACE FUNCTION learning.unit_attempt_counts(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(unit_id uuid, attempts integer, n bigint, n_correct bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with q as (select id, unit_id from catalog.questions where subject_id = p_subject and kind = 'normal'),
  c as (
    select q.unit_id, q.id,
           count(a.id) filter (where (a.selected_ord is not null or a.is_correct is not null)) as cnt,
           (array_agg(a.is_correct order by a.created_at desc) filter (where (a.selected_ord is not null or a.is_correct is not null)))[1] as latest_correct
    from q left join learning.attempts a on a.question_id = q.id and a.user_id = (select learning.effective_user(p_user))
    group by q.unit_id, q.id
  )
  select c.unit_id, c.cnt::int, count(*), count(*) filter (where c.latest_correct) from c group by c.unit_id, c.cnt
$function$;

CREATE OR REPLACE FUNCTION learning.unit_progress(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(session_id uuid, unit_id uuid, covered bigint, answered bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with s as (
    select id, question_ids, answers from learning.quiz_sessions
    where user_id = (select learning.effective_user(p_user)) and subject_id = p_subject and finished = false
  ),
  sq as (
    select s.id as session_id, q.unit_id, (s.answers -> q.id::text ->> 'selectedOrd') is not null as answered
    from s cross join unnest(s.question_ids) as u(qid)
    join catalog.questions q on q.id = u.qid and q.kind = 'normal'
  )
  select session_id, unit_id, count(*), count(*) filter (where answered) from sq group by session_id, unit_id
$function$;

CREATE OR REPLACE FUNCTION learning.unsolved_questions(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, unit_id uuid, set_id uuid, tags text[])
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select q.id, q.unit_id, q.set_id, q.tags
  from catalog.questions q
  where q.subject_id = p_subject and q.kind = 'normal'
    and not exists (select 1 from learning.attempts a where a.user_id = (select learning.effective_user(p_user)) and a.question_id = q.id and a.selected_ord is not null)
$function$;

CREATE OR REPLACE FUNCTION learning.question_stats(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(question_id uuid, unit_id uuid, set_id uuid, tags text[], topic text, difficulty text, trap_types text[], attempt_count integer, wrong_count integer, last_correct boolean, last_graded_at timestamp with time zone, wrong_after boolean, confused_after boolean, saved boolean, last_weak_at timestamp with time zone, kind text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with q as (select id, unit_id, set_id, tags, topic, difficulty, trap_types, kind from catalog.questions where subject_id = p_subject),
  d as (select m.question_id, m.at from learning.marks m join q on q.id = m.question_id where m.user_id = (select learning.effective_user(p_user)) and m.kind = 'dismissed'),
  sv as (select m.question_id, m.at from learning.marks m join q on q.id = m.question_id where m.user_id = (select learning.effective_user(p_user)) and m.kind = 'saved'),
  a as (select a.* from learning.attempts a join q on q.id = a.question_id where a.user_id = (select learning.effective_user(p_user))),
  graded as (
    select question_id,
      count(*) filter (where (selected_ord is not null or is_correct is not null)) as cnt,
      count(*) filter (where is_correct = false) as wrong,
      (array_agg(is_correct order by created_at desc) filter (where (selected_ord is not null or is_correct is not null) and is_correct is not null))[1] as last_correct,
      max(created_at) filter (where (selected_ord is not null or is_correct is not null)) as last_graded_at
    from a group by question_id
  ),
  weak as (
    select a.question_id,
      bool_or(a.is_correct = false and (d.at is null or a.created_at > d.at)) as wrong_after,
      -- D-013: 헷갈림은 "가장 최근 풀이(빼기 이후)" 의 값. 끄면 그 뒤로는 꺼진다 (bool_or 였을 때는 한 번 켜면 영원히 켜짐)
      coalesce((array_agg(a.confused order by a.created_at desc, a.id desc) filter (where d.at is null or a.created_at > d.at))[1], false) as confused_after,
      max(a.created_at) filter (where (a.is_correct = false or a.confused) and (d.at is null or a.created_at > d.at)) as last_weak_at
    from a left join d on d.question_id = a.question_id
    group by a.question_id
  ),
  ids as (select question_id from graded union select question_id from weak union select question_id from sv)
  select i.question_id, q.unit_id, q.set_id, q.tags, q.topic, q.difficulty, q.trap_types,
    coalesce(g.cnt, 0)::int, coalesce(g.wrong, 0)::int, g.last_correct, g.last_graded_at,
    coalesce(w.wrong_after, false), coalesce(w.confused_after, false),
    (s.question_id is not null and (dd.at is null or s.at > dd.at)) as saved,
    greatest(w.last_weak_at, case when s.question_id is not null and (dd.at is null or s.at > dd.at) then s.at end),
    q.kind
  from ids i
  join q on q.id = i.question_id
  left join graded g on g.question_id = i.question_id
  left join weak w on w.question_id = i.question_id
  left join sv s on s.question_id = i.question_id
  left join d dd on dd.question_id = i.question_id
$function$;

CREATE OR REPLACE FUNCTION learning.exam_start(p_subject uuid, p_title text, p_paper_kind text, p_paper_ref jsonb, p_question_ids uuid[], p_duration_sec integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_ref jsonb := coalesce(p_paper_ref, '{}'::jsonb);
  v_open learning.exam_sittings;
  v_id uuid;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다' using errcode = '42501';
  end if;
  if p_subject is null or not exists (select 1 from access.readable_subject_ids() r where r = p_subject) then
    raise exception '이 과목의 모의고사를 시작할 수 없습니다' using errcode = '42501';
  end if;
  -- 같은 시험지 동시 시작 경합 방지
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_subject::text || ':' || v_ref::text, 0));

  select * into v_open from learning.exam_sittings s
  where s.user_id = v_uid and s.subject_id = p_subject and s.paper_ref = v_ref and s.submitted_at is null
  order by s.created_at desc limit 1;
  if found then
    -- 유예 5초: TS 도메인 EXAM_GRACE_SEC=5 와 같은 값
    if clock_timestamp() <= v_open.started_at + make_interval(secs => v_open.duration_sec + 5) then
      return v_open.id;
    end if;
    perform learning.exam_finalize(v_open.id);
  end if;

  -- 문항 검사는 새로 만들 때만 — 이어 풀기는 응시 중 문항이 삭제돼도 열려야 한다(ME7)
  if p_question_ids is null or cardinality(p_question_ids) = 0 then
    raise exception '시험지에 문항이 없습니다' using errcode = '22023';
  end if;
  if array_position(p_question_ids, null) is not null then
    raise exception '시험지에 빈 문항 id 가 있습니다' using errcode = '22023';
  end if;
  if cardinality(p_question_ids) <> cardinality(array(select distinct unnest(p_question_ids))) then
    raise exception '시험지에 같은 문항이 두 번 들어 있습니다' using errcode = '22023';
  end if;
  if (select count(*) from catalog.questions q where q.id = any (p_question_ids) and q.subject_id = p_subject) <> cardinality(p_question_ids) then
    raise exception '시험지에 이 과목 문항이 아닌 것이 있습니다' using errcode = '22023';
  end if;

  -- 개념 확인 문항은 시험지에 넣을 수 없다 (채점 기준이 달라진다)
  if exists (select 1 from catalog.questions q where q.id = any (p_question_ids) and q.kind <> 'normal') then
    raise exception '시험지에 개념 확인 문항을 넣을 수 없습니다' using errcode = '22023';
  end if;

  insert into learning.exam_sittings (user_id, subject_id, title, paper_kind, paper_ref, question_ids, duration_sec, total)
  values (v_uid, p_subject, p_title, p_paper_kind, v_ref, p_question_ids, p_duration_sec, cardinality(p_question_ids))
  returning id into v_id;
  return v_id;
end $function$;

revoke all on function learning.question_stats(uuid, uuid) from public, anon;
grant execute on function learning.question_stats(uuid, uuid) to authenticated, service_role;
