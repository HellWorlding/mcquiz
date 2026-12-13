-- 학습 모드 10/19 (D-049): 레슨·요약 반입 — 반입 함수, 확인 문항 읽기 정책, 게스트용 요약 읽기, 조각 7 후속.
-- 1) curriculum.import_lesson(...)  : 레슨 한 편 반입(검사·저장 겸용). 호출자 세션(authenticated) + 편집 권한(editable_subject_ids) 확인.
--    definer 인 까닭: 개념 확인 문항(catalog.questions)·진도(learning.lesson_progress)를 한 트랜잭션에서 맞춰야 하고,
--    재반입 때만 version 이 오르게 하려는 것. service_role 은 쓰지 않는다(소유자 판정은 auth.uid()).
--    재반입 규칙: 같은 단원×트랙의 레슨은 본문·제목·상태를 바꾸고 version+1.
--      확인 문항은 "질문 + 정답 + 선지 글"이 같으면 그대로 두고(순서·해설만 갱신), 다르거나 빠진 옛 문항은
--      풀이·저장함·메모·신고 기록이 있으면 지우지 않고 레슨에서만 떼며(lesson_id null → 편집자만 읽는다), 기록이 없으면 지운다.
--      새 문항은 추가한다. 진도(lesson_progress)의 쪽 수·마지막 쪽·읽은 쪽은 새 쪽 수로 자른다(수료는 유지).
-- 2) 읽기 정책: 레슨에서 떨어진 확인 문항(kind='check', lesson_id null)은 그 과목 편집자만 읽는다.
-- 3) curriculum.lesson_checks(과목): 내보내기용(호출자 권한, RLS 그대로).
-- 4) curriculum.guest_summaries(과목): 게스트(anon)용. 공개 과목의 게시 요약만, 거름은 SQL 안에서.
-- 5) 조각 7 후속: 레슨 version 은 클라이언트가 못 바꾼다(재반입 함수만), 외래 키 인덱스.
-- 롤백: supabase/rollback/20261212205156_curriculum_content_import_down.sql

-- 1. 레슨 version 잠금 ------------------------------------------------------
-- 로그인·anon 역할의 직접 insert/update 는 version 을 바꿀 수 없다. 반입 함수(소유자 권한)와 service_role 은 바꿀 수 있다.
create function curriculum.guard_lesson_version()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' and new.version <> 1 then
      raise exception 'version 은 직접 정할 수 없습니다 (재반입으로만 오릅니다)' using errcode = '42501';
    elsif tg_op = 'UPDATE' and new.version is distinct from old.version then
      raise exception 'version 은 직접 바꿀 수 없습니다 (재반입으로만 오릅니다)' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function curriculum.guard_lesson_version() from public, anon, authenticated;
create trigger lessons_version before insert or update on curriculum.lessons
  for each row execute function curriculum.guard_lesson_version();

-- 2. 외래 키 인덱스 ---------------------------------------------------------
create index lessons_created_by_idx on curriculum.lessons (created_by) where created_by is not null;
create index lessons_track_idx on curriculum.lessons (track_id, subject_id) where track_id is not null;
create index summaries_unit_idx on curriculum.summaries (unit_id) where unit_id is not null;
create index summaries_track_idx on curriculum.summaries (track_id, subject_id) where track_id is not null;
create index lesson_progress_lesson_idx on learning.lesson_progress (lesson_id, subject_id);

-- 3. 확인 문항 읽기 정책 ----------------------------------------------------
-- 보통 문항은 과목 읽기 권한만. 레슨에 붙은 확인 문항은 그 레슨이 보일 때(게시 또는 편집자). 레슨에서 떨어진 확인 문항은 편집자만.
-- 하위 질의는 행과 무관해 쿼리당 한 번만 평가된다 (보통 문항은 kind 비교에서 끝난다)
drop policy "questions: read" on catalog.questions;
create policy "questions: read" on catalog.questions for select to authenticated
  using (
    subject_id in (select access.readable_subject_ids())
    and (
      kind = 'normal'
      or lesson_id in (select l.id from curriculum.lessons l)
      or (lesson_id is null and subject_id in (select curriculum.editable_subject_ids()))
    )
  );

-- 진도 자르기 (learning 소유 표는 learning 함수로만 쓴다). 재반입 함수(소유자 권한)와 service_role 만 부른다
create function learning.trim_lesson_progress(p_lesson uuid, p_page_count int) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if p_page_count is null or p_page_count not between 1 and 500 then
    raise exception '쪽 수가 1~500 이 아닙니다' using errcode = '22023';
  end if;
  update learning.lesson_progress lp set
    page_count = p_page_count, last_page = least(lp.last_page, p_page_count), max_page = least(lp.max_page, p_page_count), updated_at = now()
  where lp.lesson_id = p_lesson and (lp.page_count <> p_page_count or lp.last_page > p_page_count or lp.max_page > p_page_count);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function learning.trim_lesson_progress(uuid, int) from public, anon, authenticated;
grant execute on function learning.trim_lesson_progress(uuid, int) to service_role;

-- 4. 반입 함수 ---------------------------------------------------------------
-- 내부: 확인 문항 한 개의 비교 열쇠. 질문(공백·대소문자 무시) + 정답 번호 + 선지 글(순서대로)
create function curriculum.check_signature(p_prompt text, p_correct int, p_texts text[])
returns text language sql immutable set search_path = '' as $$
  select md5(lower(regexp_replace(coalesce(p_prompt, ''), '\s+', '', 'g')) || '|' || coalesce(p_correct, 0)::text || '|' ||
    coalesce((select string_agg(lower(regexp_replace(t, '\s+', '', 'g')), '|' order by o) from unnest(p_texts) with ordinality as u(t, o)), ''))
$$;
revoke all on function curriculum.check_signature(text, int, text[]) from public, anon, authenticated;

-- 내부: 이 문항에 사용자 기록이 하나라도 있는가 (풀이·저장함 담기·메모·신고·퀴즈 진행 목록). 있으면 지우지 않는다
create function curriculum.check_question_used(p_question uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from learning.attempts a where a.question_id = p_question)
      or exists (select 1 from learning.marks m where m.question_id = p_question)
      or exists (select 1 from learning.notes n where n.question_id = p_question)
      or exists (select 1 from catalog.collection_items ci where ci.question_id = p_question)
      or exists (select 1 from community.reports r where r.question_id = p_question)
      or exists (select 1 from learning.quiz_sessions qs where p_question = any(qs.question_ids))
$$;
revoke all on function curriculum.check_question_used(uuid) from public, anon, authenticated;

-- 내부: 이 문항에 사용자 기록이 하나라도 있는가 — 위 함수. 재반입 계획. 새 문항(p_questions 의 순서가 idx, 1부터)과 레슨의 지금 확인 문항을 짝지어
--   keep(그대로, question_id) · add(추가, idx) · detach(기록이 있어 레슨에서만 뗌) · delete(기록 없음, 지움)
create function curriculum.plan_check_import(p_lesson uuid, p_questions jsonb)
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
revoke all on function curriculum.plan_check_import(uuid, jsonb) from public, anon, authenticated;

-- 레슨 한 편 반입. p_questions: [{prompt, choices:[{ord,text,explanation}], correct_choice, explanation, hint, topic, difficulty, tags, format}]
-- p_dry_run 이면 아무것도 쓰지 않고 같은 모양의 보고만 돌려준다 (check 모드)
create function curriculum.import_lesson(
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
revoke all on function curriculum.import_lesson(uuid, uuid, uuid, text, text, text, int, jsonb, boolean) from public, anon;
grant execute on function curriculum.import_lesson(uuid, uuid, uuid, text, text, text, int, jsonb, boolean) to authenticated;

-- 5. 내보내기용 확인 문항 읽기 (호출자 권한: RLS 가 그대로 걸러 준다. 쓰는 곳은 편집자뿐이지만 권한을 따로 주지 않는다)
create function curriculum.lesson_checks(p_subject uuid)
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
revoke all on function curriculum.lesson_checks(uuid) from public, anon;
grant execute on function curriculum.lesson_checks(uuid) to authenticated, service_role;

-- 6. 게스트용 요약 읽기: 공개 과목의 게시 요약만 (거름은 SQL 안에서, definer)
grant usage on schema curriculum to anon;
create function curriculum.guest_summaries(p_subject uuid)
returns table (id uuid, subject_id uuid, unit_id uuid, track_id uuid, body jsonb, status text, created_at timestamptz, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select y.id, y.subject_id, y.unit_id, y.track_id, y.body, y.status, y.created_at, y.updated_at
  from curriculum.summaries y
  join catalog.subjects s on s.id = y.subject_id
  where y.subject_id = p_subject and s.visibility = 'public' and y.status = 'published'
  order by y.created_at, y.id
$$;
revoke all on function curriculum.guest_summaries(uuid) from public;
grant execute on function curriculum.guest_summaries(uuid) to anon, authenticated, service_role;
