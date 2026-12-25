-- 되돌리기(수동 실행): 복수 정답 4b/12 개인 문항 함수 정답 목록.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261225030411_multi_answer_personal_questions_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261225030411
-- 순서: 이 뒤 조각(5 이후)의 롤백을 먼저, 4a(20261225030409) 롤백보다는 먼저 실행한다.
-- 앱: 지금 앱은 개인 문항을 correct(번호 하나)로 보내므로 옛 함수로 되돌려도 그대로 동작한다.
--     앱이 correct_choices 를 보내기 시작한 뒤라면 앱을 먼저 되돌린다(옛 함수는 그 항목을 invalid:correct 로 건너뛴다).
-- 남는 것: 이미 저장된 개인 복수 정답 문항·2~3·6~10지 문항은 그대로 남는다(correct_choice null 또는 그 번호).
-- 아래 두 함수는 20261209075155_catalog_personal_questions.sql·20261212161745_catalog_check_questions.sql 의 정의를 그대로 옮긴 것이다.
begin;
create or replace function catalog.personal_item_problem(v jsonb)
returns text language plpgsql immutable set search_path = '' as $$
declare
  c jsonb;
  t jsonb;
  n int;
  k text;
begin
  if jsonb_typeof(v) is distinct from 'object' then return 'invalid:item'; end if;
  if jsonb_typeof(v->'prompt') is distinct from 'string' or btrim(v->>'prompt') = '' or char_length(v->>'prompt') > 2000 then return 'invalid:prompt'; end if;
  if jsonb_typeof(v->'choices') is distinct from 'array' then return 'invalid:choices'; end if;
  n := jsonb_array_length(v->'choices');
  if n not in (4, 5) then return 'invalid:choices'; end if;
  for c in select * from jsonb_array_elements(v->'choices') loop
    if jsonb_typeof(c) is distinct from 'object' or jsonb_typeof(c->'text') is distinct from 'string'
       or btrim(c->>'text') = '' or char_length(c->>'text') > 500 then return 'invalid:choices.text'; end if;
    if coalesce(jsonb_typeof(c->'explanation'), 'null') not in ('string', 'null')
       or char_length(coalesce(c->>'explanation', '')) > 2000 then return 'invalid:choices.explanation'; end if;
  end loop;
  if jsonb_typeof(v->'correct') is distinct from 'number' or (v->>'correct') !~ '^[0-9]+$' or (v->>'correct')::int not between 1 and n then
    return 'invalid:correct';
  end if;
  if coalesce(jsonb_typeof(v->'explanation'), 'null') not in ('string', 'null') or char_length(coalesce(v->>'explanation', '')) > 2000 then return 'invalid:explanation'; end if;
  if coalesce(jsonb_typeof(v->'hint'), 'null') not in ('string', 'null') or char_length(coalesce(v->>'hint', '')) > 500 then return 'invalid:hint'; end if;
  if coalesce(jsonb_typeof(v->'difficulty'), 'null') not in ('number', 'null')
     or (jsonb_typeof(v->'difficulty') = 'number' and ((v->>'difficulty') !~ '^[0-9]+$' or (v->>'difficulty')::int not between 1 and 4)) then
    return 'invalid:difficulty';
  end if;
  if coalesce(jsonb_typeof(v->'tags'), 'null') not in ('array', 'null') then return 'invalid:tags'; end if;
  if jsonb_typeof(v->'tags') = 'array' then
    if jsonb_array_length(v->'tags') > 10 then return 'invalid:tags'; end if;
    for t in select * from jsonb_array_elements(v->'tags') loop
      if jsonb_typeof(t) is distinct from 'string' or char_length(t #>> '{}') > 40 then return 'invalid:tags'; end if;
    end loop;
  end if;
  if coalesce(jsonb_typeof(v->'format'), 'null') not in ('string', 'null') or coalesce(nullif(v->>'format', ''), 'markdown') not in ('markdown', 'plain') then
    return 'invalid:format';
  end if;
  if coalesce(jsonb_typeof(v->'parent_question_id'), 'null') not in ('string', 'null') then return 'invalid:parent_question_id'; end if;
  if v->>'parent_question_id' is not null and (v->>'parent_question_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return 'invalid:parent_question_id';
  end if;
  return null;
end $$;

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
commit;
