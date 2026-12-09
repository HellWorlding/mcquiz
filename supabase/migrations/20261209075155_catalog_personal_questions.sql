-- 개인 문항 쓰기(UG7·UG31~34): 개인 과목에 삽입 전용으로 문항을 넣고, 풀이 기록이 없는 문항만 지운다.
-- 사용자는 표에 직접 쓰지 못한다(관리자 쓰기 정책은 personal 제외). 함수로만 쓴다.

-- 1. 부모 문항(UG34): 변형 문항이 어느 문항에서 나왔는지. 부모가 지워지면 null.
alter table catalog.questions add column parent_question_id uuid references catalog.questions(id) on delete set null;
create index questions_parent_question_idx on catalog.questions (parent_question_id) where parent_question_id is not null;
comment on column catalog.questions.parent_question_id is '변형으로 만든 문항의 원 문항. 원 문항이 지워지면 null';

-- 2. 넣기
create function catalog.add_personal_questions(p_subject uuid, p_set_title text, p_unit_path text[], p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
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
  v_correct int;
  v_ord int;
  v_key text;
  v_fmt text;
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
    if coalesce(v_title, '') = '' then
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
    begin
      v_parent := nullif(v_item->>'parent_question_id', '')::uuid;
      v_fmt := coalesce(nullif(v_item->>'format', ''), 'markdown');
      v_n := case when jsonb_typeof(v_item->'choices') = 'array' then jsonb_array_length(v_item->'choices') else 0 end;
      v_correct := (v_item->>'correct')::int;
      if jsonb_typeof(v_item) <> 'object' or coalesce(btrim(v_item->>'prompt'), '') = '' then
        v_reason := 'invalid';
      elsif v_n not in (4, 5) or v_correct is null or v_correct < 1 or v_correct > v_n then
        v_reason := 'invalid';
      elsif v_fmt not in ('markdown', 'plain') then
        v_reason := 'invalid';
      elsif exists (select 1 from jsonb_array_elements(v_item->'choices') c where jsonb_typeof(c) <> 'object' or coalesce(btrim(c->>'text'), '') = '') then
        v_reason := 'invalid';
      elsif v_parent is not null and not exists (
        select 1 from catalog.questions pq where pq.id = v_parent and pq.subject_id in (select access.readable_subject_ids())
      ) then
        v_reason := 'invalid';
      end if;
    exception when data_exception then
      v_reason := 'invalid';
    end;

    if v_reason is null then
      v_key := lower(regexp_replace(btrim(v_item->>'prompt'), '\s+', ' ', 'g'));
      if exists (
        select 1 from catalog.questions q
        where q.subject_id = p_subject and lower(regexp_replace(btrim(q.prompt), '\s+', ' ', 'g')) = v_key
      ) then
        v_reason := 'duplicate_prompt';
      end if;
    end if;

    if v_reason is not null then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('index', v_i, 'reason', v_reason));
      continue;
    end if;

    v_ord := v_ord + 1;
    insert into catalog.questions (
      set_id, subject_id, unit_id, ord, prompt, choice_count, correct_choice, explanation, hint,
      tags, difficulty, needs_review, format, parent_question_id
    ) values (
      v_set_id, p_subject, v_unit_id, v_ord, btrim(v_item->>'prompt'), v_n, v_correct,
      v_item->>'explanation', v_item->>'hint',
      coalesce(array(select jsonb_array_elements_text(coalesce(nullif(v_item->'tags', 'null'::jsonb), '[]'))), '{}'),
      v_item->>'difficulty', false, v_fmt, nullif(v_item->>'parent_question_id', '')::uuid
    ) returning id into v_qid;
    insert into catalog.choices (question_id, ord, text, explanation)
    select v_qid, c.ord, c.val->>'text', c.val->>'explanation'
    from jsonb_array_elements(v_item->'choices') with ordinality as c(val, ord);
    v_inserted := v_inserted || v_qid;
  end loop;

  return jsonb_build_object('set_id', v_set_id, 'inserted', to_jsonb(v_inserted), 'skipped', v_skipped);
end $$;

revoke all on function catalog.add_personal_questions(uuid, text, text[], jsonb) from public, anon, service_role;
grant execute on function catalog.add_personal_questions(uuid, text, text[], jsonb) to authenticated;

-- 3. 지우기: 풀이 기록·표시·메모·모의고사 답안이 없고 본인 퀴즈 세션·시험지에 들어 있지 않은 문항만. 소유 확인·기록 확인·삭제를 한 문장에서 한다.
-- 먼저 후보 행을 잠가, 동시에 들어오는 기록(FK 검사가 같은 행을 잠근다)이 끝난 뒤의 새 스냅샷으로 판정한다.
create function catalog.delete_unrecorded_questions(p_question_ids uuid[])
returns int language plpgsql security definer set search_path = '' as $$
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
    and q.subject_id in (select s.id from catalog.subjects s where s.owner_id = v_uid and s.visibility = 'personal')
    and not exists (select 1 from learning.attempts a where a.question_id = q.id)
    and not exists (select 1 from learning.marks m where m.question_id = q.id)
    and not exists (select 1 from learning.notes n where n.question_id = q.id)
    and not exists (select 1 from learning.exam_answers e where e.question_id = q.id)
    and not exists (select 1 from learning.quiz_sessions qs where qs.user_id = v_uid and q.id = any (qs.question_ids))
    and not exists (select 1 from learning.exam_sittings es where es.user_id = v_uid and q.id = any (es.question_ids));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function catalog.delete_unrecorded_questions(uuid[]) from public, anon, service_role;
grant execute on function catalog.delete_unrecorded_questions(uuid[]) to authenticated;
