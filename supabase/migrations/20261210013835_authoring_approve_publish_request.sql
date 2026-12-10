-- 사용자 생성 21/40 수정: 공개 승인을 DB 함수 하나(한 트랜잭션)로 묶는다 + 미리보기 함수에 본문 열을 더한다.
-- authoring.approve_publish_request: 관리자 확인 → 요청 행 for update + 대기 확인(아니면 already_reviewed) → 지문·원문 인용 재검사
--   → 대상 과목 확인(공개/제한만, 모의고사 전용·개인 거부) → 공백 압축·소문자 정규화 질문문으로 중복 보류(UG6) → 단원 경로(1~2단계) 만들기
--   → catalog.apply_import(새 문항만, source_filename 비움, UG4) → 요청 approved·공개 세트 id 기록. 하나라도 실패하면 전부 롤백.
-- 같은 과목으로 들어가는 승인은 과목별 advisory lock 으로 직렬화해 동시 승인이 같은 문항을 두 번 넣지 못한다.
-- pending_request_preview: tags·hint·difficulty·source_quote 열을 더해(재정의) 승인 전 재검사·화면이 같은 값을 본다. 대기 중 관리자만(UG3) 그대로.
-- 되돌리기: supabase/rollback/<이 파일>_down.sql

drop function authoring.pending_request_preview(uuid);
create function authoring.pending_request_preview(p_request_id uuid)
returns table (question_id uuid, ord int, prompt text, format text, correct_choice int, explanation text, choices jsonb,
               hint text, difficulty text, tags text[], source_quote text)
language sql stable security definer set search_path = '' as $$
  select q.id, q.ord, q.prompt, q.format, q.correct_choice, q.explanation,
         coalesce((select jsonb_agg(jsonb_build_object('ord', c.ord, 'text', c.text, 'explanation', c.explanation) order by c.ord)
                   from catalog.choices c where c.question_id = q.id), '[]'::jsonb),
         q.hint, q.difficulty, q.tags, q.source_quote
  from authoring.publish_requests r
  join catalog.questions q on q.set_id = r.set_id
  where r.id = p_request_id and r.status = 'pending' and (select access.is_admin())
  order by q.ord
$$;
revoke all on function authoring.pending_request_preview(uuid) from public, anon, authenticated;
grant execute on function authoring.pending_request_preview(uuid) to authenticated;

create function authoring.approve_publish_request(p_request_id uuid, p_subject uuid, p_unit_path text[], p_title text, p_memo text default null)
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

revoke all on function authoring.approve_publish_request(uuid, uuid, text[], text, text) from public, anon, authenticated;
grant execute on function authoring.approve_publish_request(uuid, uuid, text[], text, text) to authenticated;
comment on function authoring.approve_publish_request(uuid, uuid, text[], text, text) is '공개 승인(관리자): 재검사·중복 보류·단원·apply_import·요청 승인 기록을 한 트랜잭션으로. 실패 코드는 예외 메시지(already_reviewed 등)';
