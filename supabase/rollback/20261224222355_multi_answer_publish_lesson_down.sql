-- 되돌리기(수동 실행): 복수 정답 5/12 공개 요청·레슨 함수의 정답 표기.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261224222355_multi_answer_publish_lesson_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261224222355
-- 순서: 이 파일보다 뒤 타임스탬프의 롤백을 먼저(지금은 없음), 4b(20261224221713)·4a(20261224214634) 롤백보다는 먼저 실행한다(4a 롤백이 catalog.correct_ords 를 지운다).
-- 4a 롤백은 이 롤백 뒤에만: 이 PR 의 승인 함수는 봉투에 correct_choices 만 보내므로, 이 롤백 없이 4a 만 되돌리면 옛 apply_import 가 그 키를 무시해
--   단일 정답 승인까지 공개본 정답이 조용히 사라진다(정답 0개·needs_review true).
-- 앱 먼저: 이 조각은 앱(TS)을 바꾸지 않는다. 다만 뒤 조각의 앱이 import_lesson 에 correct_choices 만 보내기 시작했다면
--          앱을 그 이전 배포로 되돌린 뒤에 실행한다(옛 import_lesson 은 그 항목을 "정답 번호가 없음" 으로 거부한다 — 소리 나는 실패).
-- 잃는 것·바뀌는 것(복수 정답 문항이 있을 때만. 단일 정답·정답 없음 문항은 해시·열쇠가 같아 영향 없음):
--   · 공개 승인이 다시 correct_choice 만 복사 → 복수 정답 개인 문항을 승인하면 공개본은 정답 0개·needs_review true 로 조용히 들어간다.
--   · 복수 정답 문항이 든 대기 공개 요청은 해시가 바뀌어 승인이 content_changed 로 막힌다(요청을 다시 내면 된다).
--   · 복수 정답 확인 문항은 재반입 때 정답이 "없음(0)" 으로 비교돼 keep 판정이 바뀔 수 있고, lesson_checks·미리보기의 is_correct 가 빠진다.
--   · 이미 저장된 복수 정답 확인 문항(선지 정답 표시 2개 이상, correct_choice null)은 그대로 남는다.
--   · 레슨 확인 문항 선지 수가 다시 4~5 만 허용된다. 이미 저장된 2~3·6~10지 확인 문항은 남고, 그 레슨을 같은 문서로 재반입하면 거부된다.
-- 아래 함수 정의는 옛 파일을 그대로 옮긴 것이다: check_signature = 20261213043852, plan_check_import·import_lesson·lesson_checks = 20261212205156,
--   set_content_hash = 20261210051343, pending_request_preview·approve_publish_request = 20261210013835.
begin;
set local lock_timeout = '5s';

create function curriculum.check_signature(p_prompt text, p_correct int, p_texts text[])
returns text language sql immutable set search_path = '' as $$
  select md5(jsonb_build_array(
    lower(regexp_replace(coalesce(p_prompt, ''), '\s+', '', 'g')),
    coalesce(p_correct, 0),
    coalesce((select jsonb_agg(lower(regexp_replace(coalesce(t, ''), '\s+', '', 'g')) order by o) from unnest(p_texts) with ordinality as u(t, o)), '[]'::jsonb)
  )::text)
$$;
revoke all on function curriculum.check_signature(text, int, text[]) from public, anon, authenticated;

create or replace function curriculum.plan_check_import(p_lesson uuid, p_questions jsonb)
returns table (action text, idx int, question_id uuid)
language sql stable security definer set search_path = '' as $$
  with inc as (
    select i.n::int as idx,
           curriculum.check_signature(i.q->>'prompt', (i.q->>'correct_choice')::int,
             array(select c->>'text' from jsonb_array_elements(i.q->'choices') c order by (c->>'ord')::int)) as sig
    from jsonb_array_elements(coalesce(p_questions, '[]'::jsonb)) with ordinality as i(q, n)
  ), inc2 as (
    select inc.*, row_number() over (partition by sig order by idx) as rn from inc
  ), old as (
    select q.id, q.ord,
           curriculum.check_signature(q.prompt, q.correct_choice, array(select ch.text from catalog.choices ch where ch.question_id = q.id order by ch.ord)) as sig,
           curriculum.check_question_used(q.id) as used
    from catalog.questions q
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

drop function curriculum.check_signature(text, int[], text[]);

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
    if v_n not in (4, 5) then
      raise exception '개념 확인 %: 선지가 %개 (4개 또는 5개여야 함)', v_i, v_n using errcode = '22023';
    end if;
    select array_agg((c->>'ord')::int order by (c->>'ord')::int) into v_ords from jsonb_array_elements(v_q->'choices') c;
    if v_ords is distinct from (select array_agg(g order by g) from generate_series(1, v_n) g) then
      raise exception '개념 확인 %: 선지 ord 는 1..% 이어야 함', v_i, v_n using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(v_q->'choices') c where coalesce(btrim(c->>'text'), '') = '') then
      raise exception '개념 확인 %: 빈 선지가 있음', v_i using errcode = '22023';
    end if;
    if v_q->>'correct_choice' is null or (v_q->>'correct_choice')::int < 1 or (v_q->>'correct_choice')::int > v_n then
      raise exception '개념 확인 %: 정답 번호가 없거나 선지 범위를 벗어남', v_i using errcode = '22023';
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
        insert into catalog.questions (
          set_id, subject_id, unit_id, ord, prompt, choice_count, correct_choice, explanation, hint, tags, topic, difficulty,
          needs_review, format, kind, lesson_id
        ) values (
          null, p_subject, p_unit, r.idx, v_q->>'prompt', jsonb_array_length(v_q->'choices'), (v_q->>'correct_choice')::int,
          v_q->>'explanation', v_q->>'hint',
          coalesce(array(select jsonb_array_elements_text(coalesce(nullif(v_q->'tags', 'null'::jsonb), '[]'))), '{}'),
          v_q->>'topic', nullif(v_q->>'difficulty', ''), false, coalesce(nullif(v_q->>'format', ''), 'markdown'), 'check', v_id
        ) returning id into v_qid;
        insert into catalog.choices (question_id, ord, text, explanation)
        select v_qid, (c->>'ord')::int, c->>'text', c->>'explanation' from jsonb_array_elements(v_q->'choices') c;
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

create or replace function curriculum.lesson_checks(p_subject uuid)
returns table (lesson_id uuid, ord int, question jsonb)
language sql stable security invoker set search_path = '' as $$
  select q.lesson_id, q.ord,
    jsonb_build_object(
      'prompt', q.prompt,
      'choices', (select coalesce(jsonb_agg(jsonb_build_object('ord', c.ord, 'text', c.text, 'explanation', c.explanation) order by c.ord), '[]'::jsonb)
                  from catalog.choices c where c.question_id = q.id),
      'correct_choice', q.correct_choice, 'explanation', q.explanation, 'hint', q.hint, 'topic', q.topic,
      'difficulty', q.difficulty, 'tags', to_jsonb(q.tags), 'format', q.format)
  from catalog.questions q
  where q.subject_id = p_subject and q.kind = 'check' and q.lesson_id is not null
  order by q.lesson_id, q.ord, q.id
$$;

create or replace function authoring.set_content_hash(p_set uuid)
returns text language sql stable security definer set search_path = '' as $$
  select md5(coalesce(string_agg(
    q.id::text || E'\x01' || q.prompt || E'\x01' || coalesce(q.correct_choice::text, '') || E'\x01' || coalesce(q.explanation, '') || E'\x01' || coalesce(q.hint, '')
      || E'\x01' || coalesce(q.difficulty, '') || E'\x01' || coalesce(array_to_string(q.tags, ','), '') || E'\x01'
      || coalesce((select string_agg(c.ord::text || ':' || c.text || ':' || coalesce(c.explanation, ''), E'\x02' order by c.ord)
                   from catalog.choices c where c.question_id = q.id), ''),
    E'\x03' order by q.ord, q.id), ''))
  from catalog.questions q where q.set_id = p_set
$$;

create or replace function authoring.pending_request_preview(p_request_id uuid)
returns table (question_id uuid, ord int, prompt text, format text, correct_choice int, explanation text, choices jsonb,
               hint text, difficulty text, tags text[], source_quote text, content_hash text)
language sql stable security definer set search_path = '' as $$
  select q.id, q.ord, q.prompt, q.format, q.correct_choice, q.explanation,
         coalesce((select jsonb_agg(jsonb_build_object('ord', c.ord, 'text', c.text, 'explanation', c.explanation) order by c.ord)
                   from catalog.choices c where c.question_id = q.id), '[]'::jsonb),
         q.hint, q.difficulty, q.tags, q.source_quote, r.content_hash
  from authoring.publish_requests r
  join catalog.questions q on q.set_id = r.set_id
  where r.id = p_request_id and r.status = 'pending' and (select access.is_admin())
  order by q.ord
$$;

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
  for v_q in
    select q.*, coalesce((select jsonb_agg(jsonb_build_object('ord', c.ord, 'text', c.text, 'explanation', c.explanation) order by c.ord)
                          from catalog.choices c where c.question_id = q.id), '[]'::jsonb) as choices_json
    from catalog.questions q where q.set_id = v_req.set_id order by q.ord, q.id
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
      'correct_choice', v_q.correct_choice, 'explanation', v_q.explanation, 'hint', v_q.hint, 'tags', to_jsonb(v_q.tags),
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

commit;
