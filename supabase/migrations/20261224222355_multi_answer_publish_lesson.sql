-- 복수 정답 5/12: 공개 요청·레슨 함수의 정답 표기를 선지 정답 표시(choices.is_correct)로 바꾼다 (PRD-multi-answer §4.2·§7-11).
--   · 정답 표기 = 정답 ord 를 오름차순으로 ',' 로 이은 글자. 정답이 하나면 옛 correct_choice::text 와 같은 글자,
--     없으면 옛 null 과 같은 빈 글자/0 → 단일 정답 문항의 해시·서명이 바뀌지 않는다(MA10). 대기 요청 해시는 다시 찍지 않는다.
--   · authoring.set_content_hash: 정답 부분을 선지에서 읽는다(선지 글과 같은 집계 한 번).
--   · curriculum.check_signature: 정답 인자를 int → int[]. 1개 이하면 옛 jsonb 숫자 그대로, 2개 이상이면 "1,3" 글자.
--   · curriculum.plan_check_import: 새 문항은 catalog.correct_ords(correct_choice | correct_choices), 옛 문항은 선지 정답 표시.
--   · curriculum.import_lesson: 개념 확인 문항도 복수 정답 허용(팀장 결정 U4). 정답 검사는 apply_import 와 같은 규칙
--     (두 필드 함께 오류·번호 배열·범위·중복·전부 정답 오류) + 개념 확인은 정답 1개 이상 필수(기존). 선지 수 4~5 → 2~10(팀장 결정).
--     선지 insert 에서 is_correct 를 함께 넣고 옛 열 correct_choice 는 MA9 값(정답 1개면 그 번호, 아니면 null).
--   · curriculum.lesson_checks·authoring.pending_request_preview: 선지 JSON 에 is_correct 를 싣고, correct_choice 는 선지에서 계산한 MA9 값.
--   · authoring.approve_publish_request: 복사 봉투의 정답을 correct_choices(선지 정답 표시 목록)로 보낸다 → 복수 정답도 그대로 공개된다.
-- 각 함수는 최신 정의를 옮겨 정답 관련 줄만 바꿨다(create or replace 라 권한·설명 유지. check_signature 만 인자 형이 바뀌어 새로 만든다).
-- 롤백: supabase/rollback/20261224222355_multi_answer_publish_lesson_down.sql

set local lock_timeout = '5s';

-- 1. 공개 요청 내용 해시 (최신: 20261210051343) -------------------------------------------
create or replace function authoring.set_content_hash(p_set uuid)
returns text language sql stable security definer set search_path = '' as $$
  select md5(coalesce(string_agg(
    q.id::text || E'\x01' || q.prompt || E'\x01' || coalesce(ch.correct, '') || E'\x01' || coalesce(q.explanation, '') || E'\x01' || coalesce(q.hint, '')
      || E'\x01' || coalesce(q.difficulty, '') || E'\x01' || coalesce(array_to_string(q.tags, ','), '') || E'\x01'
      || coalesce(ch.texts, ''),
    E'\x03' order by q.ord, q.id), ''))
  from catalog.questions q
  left join lateral (
    select string_agg(c.ord::text || ':' || c.text || ':' || coalesce(c.explanation, ''), E'\x02' order by c.ord) as texts,
           string_agg(c.ord::text, ',' order by c.ord) filter (where c.is_correct) as correct
    from catalog.choices c where c.question_id = q.id
  ) ch on true
  where q.set_id = p_set
$$;

-- 2. 확인 문항 비교 열쇠 (최신: 20261213043852) --------------------------------------------
create function curriculum.check_signature(p_prompt text, p_correct int[], p_texts text[])
returns text language sql immutable set search_path = '' as $$
  select md5(jsonb_build_array(
    lower(regexp_replace(coalesce(p_prompt, ''), '\s+', '', 'g')),
    case when coalesce(cardinality(p_correct), 0) <= 1 then to_jsonb(coalesce(p_correct[1], 0))
         else to_jsonb((select string_agg(o::text, ',' order by o) from unnest(p_correct) o)) end,
    coalesce((select jsonb_agg(lower(regexp_replace(coalesce(t, ''), '\s+', '', 'g')) order by o) from unnest(p_texts) with ordinality as u(t, o)), '[]'::jsonb)
  )::text)
$$;
revoke all on function curriculum.check_signature(text, int[], text[]) from public, anon, authenticated;

-- 3. 재반입 계획 (최신: 20261212205156) ------------------------------------------------------
create or replace function curriculum.plan_check_import(p_lesson uuid, p_questions jsonb)
returns table (action text, idx int, question_id uuid)
language sql stable security definer set search_path = '' as $$
  with inc as (
    select i.n::int as idx,
           curriculum.check_signature(i.q->>'prompt', catalog.correct_ords(i.q->'correct_choice', i.q->'correct_choices'),
             array(select c->>'text' from jsonb_array_elements(i.q->'choices') c order by (c->>'ord')::int)) as sig
    from jsonb_array_elements(coalesce(p_questions, '[]'::jsonb)) with ordinality as i(q, n)
  ), inc2 as (
    select inc.*, row_number() over (partition by sig order by idx) as rn from inc
  ), old as (
    select q.id, q.ord, curriculum.check_signature(q.prompt, ch.correct, ch.texts) as sig,
           curriculum.check_question_used(q.id) as used
    from catalog.questions q
    left join lateral (
      select array_agg(c.text order by c.ord) as texts, array_agg(c.ord order by c.ord) filter (where c.is_correct) as correct
      from catalog.choices c where c.question_id = q.id
    ) ch on true
    where p_lesson is not null and q.lesson_id = p_lesson and q.kind = 'check'
  ), old2 as (
    select old.*, row_number() over (partition by sig order by ord, id) as rn from old
  )
  select 'keep'::text, inc2.idx, old2.id from inc2 join old2 on old2.sig = inc2.sig and old2.rn = inc2.rn
  union all
  select 'add', inc2.idx, null::uuid from inc2 where not exists (select 1 from old2 where old2.sig = inc2.sig and old2.rn = inc2.rn)
  union all
  select case when old2.used then 'detach' else 'delete' end, null::int, old2.id
  from old2 where not exists (select 1 from inc2 where inc2.sig = old2.sig and inc2.rn = old2.rn)
$$;

-- 옛 서명(정답 int)은 위 계획 함수만 불렀다
drop function curriculum.check_signature(text, int, text[]);

-- 4. 레슨 반입 (최신: 20261212205156) ---------------------------------------------------------
-- p_questions: [{prompt, choices:[{ord,text,explanation}], correct_choice | correct_choices, explanation, hint, topic, difficulty, tags, format}]
create or replace function curriculum.import_lesson(
  p_subject uuid, p_unit uuid, p_track uuid, p_title text, p_body_md text, p_status text,
  p_page_count int, p_questions jsonb, p_dry_run boolean default false
) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_lesson curriculum.lessons;
  v_id uuid;
  v_action text;
  v_version int;
  v_q jsonb;
  v_n int;
  v_i int := 0;
  v_ords int[];
  v_correct int[];
  v_qid uuid;
  r record;
  c_add int := 0; c_keep int := 0; c_detach int := 0; c_delete int := 0;
  v_trimmed int := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  -- 읽을 수 없는 과목·없는 과목·편집 권한 없음은 모두 같은 거부 (존재 여부를 알리지 않는다)
  if p_subject is null or p_subject not in (select curriculum.editable_subject_ids()) then
    raise exception '이 과목에 레슨을 넣을 권한이 없습니다' using errcode = '42501';
  end if;
  if not exists (select 1 from catalog.units u where u.id = p_unit and u.subject_id = p_subject) then
    raise exception '단원이 이 과목에 없습니다' using errcode = '22023';
  end if;
  if p_track is not null and not exists (select 1 from curriculum.tracks t where t.id = p_track and t.subject_id = p_subject) then
    raise exception '트랙이 이 과목에 없습니다' using errcode = '22023';
  end if;
  if p_status not in ('draft', 'published') then
    raise exception 'status 는 draft 또는 published 여야 합니다' using errcode = '22023';
  end if;
  if p_page_count is null or p_page_count not between 1 and 500 then
    raise exception '쪽 수가 1~500 이 아닙니다' using errcode = '22023';
  end if;
  p_questions := coalesce(p_questions, '[]'::jsonb);
  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) > 30 then
    raise exception '개념 확인 문항은 30개까지 배열로 보냅니다' using errcode = '22023';
  end if;
  for v_q in select * from jsonb_array_elements(p_questions) loop
    v_i := v_i + 1;
    if coalesce(btrim(v_q->>'prompt'), '') = '' then
      raise exception '개념 확인 %: 질문이 비어 있음', v_i using errcode = '22023';
    end if;
    if jsonb_typeof(v_q->'choices') is distinct from 'array' then
      raise exception '개념 확인 %: choices 가 배열이 아님', v_i using errcode = '22023';
    end if;
    v_n := jsonb_array_length(v_q->'choices');
    if v_n not between 2 and 10 then
      raise exception '개념 확인 %: 선지가 %개 (2~10개여야 함)', v_i, v_n using errcode = '22023';
    end if;
    select array_agg((c->>'ord')::int order by (c->>'ord')::int) into v_ords from jsonb_array_elements(v_q->'choices') c;
    if v_ords is distinct from (select array_agg(g order by g) from generate_series(1, v_n) g) then
      raise exception '개념 확인 %: 선지 ord 는 1..% 이어야 함', v_i, v_n using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(v_q->'choices') c where coalesce(btrim(c->>'text'), '') = '') then
      raise exception '개념 확인 %: 빈 선지가 있음', v_i using errcode = '22023';
    end if;
    -- 정답: correct_choices(번호 배열) 또는 correct_choice(번호 하나). 검사 규칙은 catalog.apply_import 와 같다
    if coalesce(jsonb_typeof(v_q->'correct_choices'), 'null') <> 'null' then
      if v_q->>'correct_choice' is not null then
        raise exception '개념 확인 %: correct_choice 와 correct_choices 를 함께 쓸 수 없음', v_i using errcode = '22023';
      end if;
      if jsonb_typeof(v_q->'correct_choices') <> 'array' or exists (
        select 1 from jsonb_array_elements(v_q->'correct_choices') e where jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^[0-9]{1,3}$'
      ) then
        raise exception '개념 확인 %: correct_choices 는 선지 번호 배열이어야 함', v_i using errcode = '22023';
      end if;
    end if;
    v_correct := catalog.correct_ords(v_q->'correct_choice', v_q->'correct_choices');
    if cardinality(v_correct) = 0 or exists (select 1 from unnest(v_correct) o where o < 1 or o > v_n) then
      raise exception '개념 확인 %: 정답 번호가 없거나 선지 범위를 벗어남', v_i using errcode = '22023';
    end if;
    if cardinality(v_correct) <> (select count(distinct o) from unnest(v_correct) o) then
      raise exception '개념 확인 %: 정답 번호가 겹침 (%)', v_i, array_to_string(v_correct, ',') using errcode = '22023';
    end if;
    if cardinality(v_correct) = v_n then
      raise exception '개념 확인 %: 선지 %개가 모두 정답임 (정답은 선지 수보다 적어야 함)', v_i, v_n using errcode = '22023';
    end if;
    if coalesce(nullif(v_q->>'format', ''), 'markdown') not in ('markdown', 'plain') then
      raise exception '개념 확인 %: format 은 markdown 또는 plain 이어야 함', v_i using errcode = '22023';
    end if;
  end loop;

  -- 같은 단원×트랙의 동시 반입을 한 줄로 세운다
  perform pg_advisory_xact_lock(hashtextextended('curriculum_lesson:' || p_unit::text || ':' || coalesce(p_track::text, ''), 0));
  select * into v_lesson from curriculum.lessons l where l.unit_id = p_unit and l.track_id is not distinct from p_track for update;
  v_id := v_lesson.id;
  v_action := case when v_id is null then 'create' else 'update' end;
  v_version := case when v_id is null then 1 else v_lesson.version + 1 end;

  for r in select * from curriculum.plan_check_import(v_id, p_questions) loop
    if r.action = 'add' then c_add := c_add + 1;
    elsif r.action = 'keep' then c_keep := c_keep + 1;
    elsif r.action = 'detach' then c_detach := c_detach + 1;
    else c_delete := c_delete + 1; end if;
  end loop;
  if v_id is not null then
    select count(*) into v_trimmed from learning.lesson_progress lp
    where lp.lesson_id = v_id and (lp.last_page > p_page_count or lp.max_page > p_page_count);
  end if;

  if not p_dry_run then
    if v_id is null then
      insert into curriculum.lessons (subject_id, unit_id, track_id, title, body_md, status)
      values (p_subject, p_unit, p_track, p_title, p_body_md, p_status) returning id into v_id;
    else
      update curriculum.lessons set title = p_title, body_md = p_body_md, status = p_status, version = v_version where id = v_id;
    end if;

    for r in select * from curriculum.plan_check_import(v_id, p_questions) loop
      v_q := case when r.idx is null then null else p_questions->(r.idx - 1) end;
      if r.action = 'delete' then
        -- 행을 잠가(풀이 기록의 FK 확인이 기다린다) 기록 없음을 다시 확인한다. 계획 뒤에 기록이 생겼으면 지우지 않고 뗀다
        perform 1 from catalog.questions where id = r.question_id for update;
        if curriculum.check_question_used(r.question_id) then
          update catalog.questions set lesson_id = null where id = r.question_id;
        else
          delete from catalog.questions where id = r.question_id;
        end if;
      elsif r.action = 'detach' then
        update catalog.questions set lesson_id = null where id = r.question_id;
      elsif r.action = 'keep' then
        -- 글·정답이 같으므로 풀이 기록의 뜻은 그대로. 순서와 설명류만 새 값으로
        update catalog.questions q set
          ord = r.idx, explanation = v_q->>'explanation', hint = v_q->>'hint', topic = v_q->>'topic',
          difficulty = nullif(v_q->>'difficulty', ''),
          tags = coalesce(array(select jsonb_array_elements_text(coalesce(nullif(v_q->'tags', 'null'::jsonb), '[]'))), '{}'),
          format = coalesce(nullif(v_q->>'format', ''), 'markdown')
        where q.id = r.question_id;
        update catalog.choices ch set explanation = c->>'explanation'
        from jsonb_array_elements(v_q->'choices') c
        where ch.question_id = r.question_id and ch.ord = (c->>'ord')::int;
      else
        v_correct := catalog.correct_ords(v_q->'correct_choice', v_q->'correct_choices');
        insert into catalog.questions (
          set_id, subject_id, unit_id, ord, prompt, choice_count, correct_choice, explanation, hint, tags, topic, difficulty,
          needs_review, format, kind, lesson_id
        ) values (
          null, p_subject, p_unit, r.idx, v_q->>'prompt', jsonb_array_length(v_q->'choices'),
          case when cardinality(v_correct) = 1 then v_correct[1] end,  -- 옛 열: MA9
          v_q->>'explanation', v_q->>'hint',
          coalesce(array(select jsonb_array_elements_text(coalesce(nullif(v_q->'tags', 'null'::jsonb), '[]'))), '{}'),
          v_q->>'topic', nullif(v_q->>'difficulty', ''), false, coalesce(nullif(v_q->>'format', ''), 'markdown'), 'check', v_id
        ) returning id into v_qid;
        insert into catalog.choices (question_id, ord, text, explanation, is_correct)
        select v_qid, (c->>'ord')::int, c->>'text', c->>'explanation', (c->>'ord')::int = any(v_correct)
        from jsonb_array_elements(v_q->'choices') c;
      end if;
    end loop;

    if v_action = 'update' then
      perform learning.trim_lesson_progress(v_id, p_page_count);
    end if;
  end if;

  return jsonb_build_object(
    'lesson_id', v_id, 'action', v_action, 'version', v_version, 'dry_run', p_dry_run,
    'checks', jsonb_build_object('add', c_add, 'keep', c_keep, 'detach', c_detach, 'delete', c_delete),
    'progress_trimmed', v_trimmed
  );
end $$;

-- 5. 내보내기용 확인 문항 읽기 (최신: 20261212205156) ----------------------------------------
create or replace function curriculum.lesson_checks(p_subject uuid)
returns table (lesson_id uuid, ord int, question jsonb)
language sql stable security invoker set search_path = '' as $$
  select q.lesson_id, q.ord,
    jsonb_build_object(
      'prompt', q.prompt,
      'choices', coalesce(ch.choices, '[]'::jsonb),
      'correct_choice', case when cardinality(ch.correct) = 1 then ch.correct[1] end,  -- 옛 키: MA9
      'explanation', q.explanation, 'hint', q.hint, 'topic', q.topic,
      'difficulty', q.difficulty, 'tags', to_jsonb(q.tags), 'format', q.format)
  from catalog.questions q
  left join lateral (
    select jsonb_agg(jsonb_build_object('ord', c.ord, 'text', c.text, 'explanation', c.explanation, 'is_correct', c.is_correct) order by c.ord) as choices,
           array_agg(c.ord order by c.ord) filter (where c.is_correct) as correct
    from catalog.choices c where c.question_id = q.id
  ) ch on true
  where q.subject_id = p_subject and q.kind = 'check' and q.lesson_id is not null
  order by q.lesson_id, q.ord, q.id
$$;

-- 6. 공개 요청 미리보기 (최신: 20261210013835) -----------------------------------------------
create or replace function authoring.pending_request_preview(p_request_id uuid)
returns table (question_id uuid, ord int, prompt text, format text, correct_choice int, explanation text, choices jsonb,
               hint text, difficulty text, tags text[], source_quote text, content_hash text)
language sql stable security definer set search_path = '' as $$
  select q.id, q.ord, q.prompt, q.format,
         case when cardinality(ch.correct) = 1 then ch.correct[1] end,  -- 옛 열: MA9
         q.explanation, coalesce(ch.choices, '[]'::jsonb),
         q.hint, q.difficulty, q.tags, q.source_quote, r.content_hash
  from authoring.publish_requests r
  join catalog.questions q on q.set_id = r.set_id
  left join lateral (
    select jsonb_agg(jsonb_build_object('ord', c.ord, 'text', c.text, 'explanation', c.explanation, 'is_correct', c.is_correct) order by c.ord) as choices,
           array_agg(c.ord order by c.ord) filter (where c.is_correct) as correct
    from catalog.choices c where c.question_id = q.id
  ) ch on true
  where r.id = p_request_id and r.status = 'pending' and (select access.is_admin())
  order by q.ord
$$;

-- 7. 공개 승인 (최신: 20261210013835) ---------------------------------------------------------
create or replace function authoring.approve_publish_request(p_request_id uuid, p_subject uuid, p_unit_path text[], p_title text, p_content_hash text, p_memo text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_req authoring.publish_requests;
  v_title text := btrim(coalesce(p_title, ''));
  v_depth int := coalesce(cardinality(p_unit_path), 0);
  v_subject catalog.subjects;
  v_parent uuid := null;
  v_unit uuid;
  v_name text;
  v_no int;
  v_i int;
  v_total int;
  v_seen text[] := '{}';
  v_key text;
  v_ord int := 0;
  v_inserts jsonb := '[]'::jsonb;
  v_q record;
  v_result jsonb;
  v_held int;
begin
  if v_uid is null or not (select access.is_admin()) then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  if v_title = '' or char_length(v_title) > 100 then raise exception 'invalid_title' using errcode = '22023'; end if;
  if v_depth not between 1 and 2 then raise exception 'invalid_unit_path' using errcode = '22023'; end if;
  for v_i in 1..v_depth loop
    v_name := btrim(coalesce(p_unit_path[v_i], ''));
    if v_name = '' or char_length(v_name) > 200 then raise exception 'invalid_unit_path' using errcode = '22023'; end if;
  end loop;
  if p_memo is not null and char_length(p_memo) > 500 then raise exception 'invalid_memo' using errcode = '22023'; end if;

  -- 같은 과목으로 들어가는 승인을 직렬화한다(중복 판정이 서로의 커밋을 보게)
  perform pg_advisory_xact_lock(hashtextextended('approve_publish:' || p_subject::text, 0));

  select * into v_req from authoring.publish_requests where id = p_request_id for update;
  if not found then raise exception 'request_not_found' using errcode = 'P0002'; end if;
  if v_req.status <> 'pending' then raise exception 'already_reviewed' using errcode = 'P0001'; end if;

  -- 내용 고정: 세트·문항 행을 잠근 뒤(소유자의 추가·삭제·수정이 기다린다) 해시를 비교한다
  perform 1 from catalog.question_sets where id = v_req.set_id for update;
  perform 1 from catalog.questions where set_id = v_req.set_id for update;
  if v_req.content_hash is null or p_content_hash is distinct from v_req.content_hash
     or authoring.set_content_hash(v_req.set_id) is distinct from v_req.content_hash then
    raise exception 'content_changed' using errcode = 'P0001';
  end if;

  select * into v_subject from catalog.subjects where id = p_subject;
  if not found then raise exception 'subject_not_found' using errcode = 'P0002'; end if;
  if v_subject.visibility = 'personal' then raise exception 'subject_personal' using errcode = '22023'; end if;
  if v_subject.exam_only then raise exception 'subject_exam_only' using errcode = '22023'; end if;

  select count(*) into v_total from catalog.questions where set_id = v_req.set_id;
  if v_total = 0 then raise exception 'empty_set' using errcode = '22023'; end if;
  -- UG5 재검사: 지문 블록·지문 태그, 원문 인용
  if exists (select 1 from catalog.questions q where q.set_id = v_req.set_id
             and (q.prompt ~ '^\s*>\s*\*\*\[지문' or exists (select 1 from unnest(q.tags) t where btrim(t) ~ '^#?지문'))) then
    raise exception 'passage_set' using errcode = '22023';
  end if;
  if exists (select 1 from catalog.questions q where q.set_id = v_req.set_id and btrim(coalesce(q.source_quote, '')) <> '') then
    raise exception 'source_quote_set' using errcode = '22023';
  end if;

  -- 단원 경로(find or create)
  for v_i in 1..v_depth loop
    v_name := btrim(p_unit_path[v_i]);
    select u.id into v_unit from catalog.units u
    where u.subject_id = p_subject and u.parent_id is not distinct from v_parent and u.title = v_name order by u.sort limit 1;
    if v_unit is null then
      v_no := nullif(substring(v_name from '^\s*(\d{1,6})'), '')::int;
      if v_no is not null and exists (select 1 from catalog.units u where u.subject_id = p_subject and u.parent_id is not distinct from v_parent and u.no = v_no) then
        v_no := null;
      end if;
      insert into catalog.units (subject_id, parent_id, no, title, sort)
      values (p_subject, v_parent, v_no, v_name,
              coalesce(v_no, (select coalesce(max(u.sort), 0) + 1 from catalog.units u where u.subject_id = p_subject and u.parent_id is not distinct from v_parent)))
      returning id into v_unit;
    end if;
    v_parent := v_unit;
    if v_i < v_depth then v_unit := null; end if;
  end loop;

  -- 새 문항만: 과목 안 정규화 질문문(공백 제거·소문자)이 같으면 보류, 세트 안 중복도 한 번만
  -- 정답은 선지 정답 표시 목록(correct_choices)으로 복사한다 — 복수 정답도 그대로 옮긴다
  for v_q in
    select q.*, coalesce(ch.choices_json, '[]'::jsonb) as choices_json, coalesce(ch.correct, '[]'::jsonb) as correct_json
    from catalog.questions q
    left join lateral (
      select jsonb_agg(jsonb_build_object('ord', c.ord, 'text', c.text, 'explanation', c.explanation) order by c.ord) as choices_json,
             jsonb_agg(c.ord order by c.ord) filter (where c.is_correct) as correct
      from catalog.choices c where c.question_id = q.id
    ) ch on true
    where q.set_id = v_req.set_id order by q.ord, q.id
  loop
    v_key := lower(regexp_replace(v_q.prompt, '\s+', '', 'g'));
    if v_key = any (v_seen) or exists (
      select 1 from catalog.questions e where e.subject_id = p_subject and lower(regexp_replace(e.prompt, '\s+', '', 'g')) = v_key
    ) then
      continue;
    end if;
    v_seen := v_seen || v_key;
    v_ord := v_ord + 1;
    v_inserts := v_inserts || jsonb_build_object(
      'unit_id', v_unit, 'unit_confidence', 1, 'ord', v_ord, 'prompt', v_q.prompt, 'choices', v_q.choices_json,
      'correct_choices', v_q.correct_json, 'explanation', v_q.explanation, 'hint', v_q.hint, 'tags', to_jsonb(v_q.tags),
      'difficulty', v_q.difficulty, 'format', v_q.format, 'source_quote', null);
  end loop;
  v_held := v_total - v_ord;
  if v_ord = 0 then raise exception 'all_held' using errcode = 'P0001'; end if;

  v_result := catalog.apply_import(encode(convert_to(jsonb_build_object(
    'subject_id', p_subject,
    'set', jsonb_build_object('title', v_title, 'source_filename', null, 'created_by', v_uid),
    'inserts', v_inserts, 'updates', '[]'::jsonb)::text, 'UTF8'), 'base64'));

  update authoring.publish_requests
  set status = 'approved', reviewed_at = now(), reviewed_by = v_uid, reason = nullif(btrim(coalesce(p_memo, '')), ''),
      published_set_id = (v_result->>'set_id')::uuid
  where id = p_request_id;

  return jsonb_build_object('published_set_id', v_result->>'set_id', 'inserted', (v_result->>'inserted')::int, 'held', v_held);
end $$;
