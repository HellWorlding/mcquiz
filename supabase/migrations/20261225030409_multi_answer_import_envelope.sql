-- 복수 정답 4a/12: 반입 함수가 정답 목록을 받아 선지에 저장 (PRD-multi-answer §4.2·§7-10, 형식 format-multi-answer §B).
--   · catalog.questions.choice_count 검사를 (4,5) → 2~10 으로 완화한다(캡틴 지시 2026-12-25).
--   · catalog.correct_ords: 봉투의 정답 표기(단일 correct_choice 또는 목록 correct_choices)를 오름차순 ord 배열로.
--   · catalog.apply_import: 최신 정의(20261212161745)를 옮겨 정답 관련 줄만 바꾼다.
--       - 선지 2~10개. correct_choices(번호 배열)와 correct_choice(번호 하나)를 받고, 둘 다 값이 있으면 오류.
--       - 범위 밖·겹친 번호, 전부 정답(정답 수 = 선지 수), answer_count(값이 있을 때) 불일치는 오류.
--       - 선지 insert 문에서 is_correct 를 함께 넣는다(선지마다 update 하지 않는다, §7-10).
--       - 옛 열 correct_choice 는 MA9 값(정답 1개면 그 번호, 아니면 null)으로 같은 트랜잭션에서 채운다
--         → 확장 마이그레이션의 deferred 동기화 트리거는 아무 일도 하지 않는다.
--       - needs_review 는 정답이 0개일 때 true(기존 "correct_choice 가 null 이면" 과 같은 뜻, MA2).
-- 개인 문항 함수(add_personal_questions·personal_item_problem)는 조각 4b 에서 바꾼다.
-- 롤백: supabase/rollback/20261225030409_multi_answer_import_envelope_down.sql

set local lock_timeout = '5s';

-- 1. 선지 수 2~10 ------------------------------------------------------------------
alter table catalog.questions drop constraint questions_choice_count_check;
alter table catalog.questions add constraint questions_choice_count_check check (choice_count between 2 and 10);

-- 2. 정답 표기 → ord 배열 (검사는 부르는 쪽이 먼저 한다) ------------------------------------
-- p_list 가 배열이면 그 번호들, 아니면 p_single 이 값이면 그 하나, 둘 다 없으면 빈 배열. 오름차순.
create function catalog.correct_ords(p_single jsonb, p_list jsonb)
returns int[] language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(p_list) = 'array' then
      coalesce((select array_agg((e #>> '{}')::int order by (e #>> '{}')::int) from jsonb_array_elements(p_list) e), '{}'::int[])
    when coalesce(jsonb_typeof(p_single), 'null') <> 'null' then array[(p_single #>> '{}')::int]
    else '{}'::int[]
  end
$$;
-- apply_import 는 호출자 권한(invoker)으로 돈다 → 관리자 세션(authenticated)·service_role 이 부를 수 있어야 한다. 순수 함수라 노출해도 읽는 것이 없다
revoke all on function catalog.correct_ords(jsonb, jsonb) from public, anon;
grant execute on function catalog.correct_ords(jsonb, jsonb) to authenticated, service_role;

-- 3. 반입 함수 ----------------------------------------------------------------------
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
  v_correct int[];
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
    if v_n not between 2 and 10 then
      raise exception '문항 %: 선지가 %개 (2~10개여야 함)', v_i, v_n using errcode = '22023';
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
    -- 정답: correct_choices(번호 배열) 또는 correct_choice(번호 하나). 둘 다 값이 있으면 오류(format-multi-answer §B)
    if coalesce(jsonb_typeof(v_q->'correct_choices'), 'null') <> 'null' then
      if v_q->>'correct_choice' is not null then
        raise exception '문항 %: correct_choice 와 correct_choices 를 함께 쓸 수 없음', v_i using errcode = '22023';
      end if;
      if jsonb_typeof(v_q->'correct_choices') <> 'array' or exists (
        select 1 from jsonb_array_elements(v_q->'correct_choices') e where jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^[0-9]+$'
      ) then
        raise exception '문항 %: correct_choices 는 선지 번호 배열이어야 함', v_i using errcode = '22023';
      end if;
    end if;
    v_correct := catalog.correct_ords(v_q->'correct_choice', v_q->'correct_choices');
    if exists (select 1 from unnest(v_correct) o where o < 1 or o > v_n) then
      raise exception '문항 %: 정답 번호 % 가 선지 범위를 벗어남', v_i, array_to_string(v_correct, ',') using errcode = '22023';
    end if;
    if cardinality(v_correct) <> (select count(distinct o) from unnest(v_correct) o) then
      raise exception '문항 %: 정답 번호가 겹침 (%)', v_i, array_to_string(v_correct, ',') using errcode = '22023';
    end if;
    if cardinality(v_correct) = v_n then
      raise exception '문항 %: 선지 %개가 모두 정답임 (정답은 선지 수보다 적어야 함)', v_i, v_n using errcode = '22023';
    end if;
    -- answer_count: 적었을 때만 대조값으로 본다
    if coalesce(jsonb_typeof(v_q->'answer_count'), 'null') <> 'null'
       and (jsonb_typeof(v_q->'answer_count') <> 'number' or (v_q->>'answer_count') !~ '^[0-9]+$'
            or (v_q->>'answer_count')::int <> cardinality(v_correct)) then
      raise exception '문항 %: answer_count % 가 정답 수 % 와 다름', v_i, v_q->>'answer_count', cardinality(v_correct) using errcode = '22023';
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
    v_correct := catalog.correct_ords(v_q->'correct_choice', v_q->'correct_choices');
    insert into catalog.questions (
      set_id, subject_id, unit_id, unit_confidence, ord, prompt, choice_count, correct_choice, explanation, hint,
      tags, points, topic, difficulty, trap_types, source_quote, source_page, needs_review, format
    ) values (
      v_set_id, v_subject, (v_q->>'unit_id')::uuid, (v_q->>'unit_confidence')::numeric, coalesce((v_q->>'ord')::int, 0),
      v_q->>'prompt', jsonb_array_length(v_q->'choices'),
      case when cardinality(v_correct) = 1 then v_correct[1] end,  -- 옛 열: MA9
      v_q->>'explanation', v_q->>'hint',
      coalesce(array(select jsonb_array_elements_text(coalesce(v_q->'tags', '[]'))), '{}'), (v_q->>'points')::numeric,
      v_q->>'topic', v_q->>'difficulty',
      coalesce(array(select jsonb_array_elements_text(coalesce(v_q->'trap_types', '[]'))), '{}'),
      v_q->>'source_quote', (v_q->>'source_page')::int,
      coalesce((v_q->>'needs_review')::boolean, false) or cardinality(v_correct) = 0,
      coalesce(nullif(v_q->>'format', ''), 'markdown')
    ) returning id into v_qid;
    insert into catalog.choices (question_id, ord, text, explanation, is_correct)
    select v_qid, (c->>'ord')::int, c->>'text', c->>'explanation', (c->>'ord')::int = any(v_correct)
    from jsonb_array_elements(v_q->'choices') c;
    v_inserted := v_inserted + 1;
  end loop;

  -- 덮어쓰기: 질문·메타·선지를 바꾸고 세트·번호(ord)는 그대로 둔다
  for v_q in select * from jsonb_array_elements(coalesce(v->'updates', '[]')) loop
    v_qid := (v_q->>'id')::uuid;
    v_correct := catalog.correct_ords(v_q->'correct_choice', v_q->'correct_choices');
    update catalog.questions q set
      subject_id = v_subject,
      unit_id = (v_q->>'unit_id')::uuid,
      unit_confidence = (v_q->>'unit_confidence')::numeric,
      prompt = v_q->>'prompt',
      choice_count = jsonb_array_length(v_q->'choices'),
      correct_choice = case when cardinality(v_correct) = 1 then v_correct[1] end,  -- 옛 열: MA9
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
      needs_review = coalesce((v_q->>'needs_review')::boolean, false) or cardinality(v_correct) = 0,
      format = coalesce(nullif(v_q->>'format', ''), q.format)
    where id = v_qid and subject_id = v_subject and kind = 'normal';  -- 개념 확인 문항은 문항 반입으로 덮어쓰지 않는다
    if not found then
      raise exception '덮어쓸 문항 % 을(를) 이 과목에서 찾을 수 없습니다', v_qid using errcode = 'P0002';
    end if;
    delete from catalog.choices where question_id = v_qid;
    insert into catalog.choices (question_id, ord, text, explanation, is_correct)
    select v_qid, (c->>'ord')::int, c->>'text', c->>'explanation', (c->>'ord')::int = any(v_correct)
    from jsonb_array_elements(v_q->'choices') c;
    v_updated := v_updated + 1;
    if v_set_id is null then
      select q.set_id into v_set_id from catalog.questions q where q.id = v_qid;
    end if;
  end loop;

  return jsonb_build_object('set_id', v_set_id, 'inserted', v_inserted, 'updated', v_updated);
end;
$function$;

