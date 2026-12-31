-- 답한 세션만 이어서 풀기·문항 사용으로 센다 (주소 4/4, HK 결정 2026-12-30: 선택지 A).
-- 풀이 화면이 열릴 때 세션을 만들고 주소를 /quiz/<세션 uuid> 로 바꾸므로, 열기만 하고 답하지 않은 세션이 생긴다.
-- 그런 세션을 세 곳이 "있음" 으로 보면 안 된다:
--   learning.practice_overview        과목 화면 "이어서 풀기" 목록·단원 진행 (10개 제한보다 먼저 거른다 — 빈 세션이 진짜 이어 풀 세션을 밀어내지 않게)
--   catalog.delete_unrecorded_questions 내 세트 문항 지우기: 열기만 한 세트도 지워진다 ("풀이에 쓰인 문항" 으로 막지 않는다)
--   curriculum.check_question_used     레슨 재반입: 누가 열기만 한 확인 문항도 지운다(떼어 내기만 하지 않는다)
-- 예전에도 답 없이 시간만 저장된 세션(30초·탭 숨김 저장)·"틀린 문제 다시 풀기" 직후 세션·헷갈림만 켠 세션이 그렇게 셌다 — 함께 바뀐다.
-- 헷갈림·풀이 기록은 learning.attempts 에 남으므로 위 함수들이 attempts 로 따로 본다.
--
-- 정의는 learning.session_has_answer 한 곳: 답함 = 고른 선지 목록이 비어 있지 않음(새 모양 selectedOrds) 또는 selectedOrd 가 null 이 아님(옛 모양).
-- practice_overview 의 session_questions·unit_progress 가 문항별로 쓰는 정의와 같다. 문항 종류·과목은 보지 않는다.
-- 성능: 하위 질의(exists·jsonb_each) 없이 식 하나라 호출하는 쪽에 인라인된다(language sql immutable, security definer·set 없음 — set 이 있으면 인라인되지 않는다).
--   그래서 search_path 를 고정하는 대신 이름을 모두 pg_catalog 로 쓴다(pg_catalog 는 늘 맨 앞에 찾는다).
-- 세 함수는 원래 본문을 그대로 옮기고 quiz_sessions 조건에 session_has_answer 만 더했다. 문항 담음 검사가 있는 두 곳은 case 로 순서를 고정했다
--   (PGlite 2만 행 측정: 원래 8.6ms · 그냥 and 362ms · case 14.7ms). 시그니처·security·권한은 그대로(권한 줄도 원래 것을 다시 적었다).
--   practice_overview: 20261226150259_practice_overview · delete_unrecorded_questions: 20261212161745_catalog_check_questions(최신) · check_question_used: 20261212205156_curriculum_content_import
-- learning.unit_progress(옛 RPC)는 고치지 않는다: 빈 세션은 answered 0 행만 더하고, 진행 표시는 answered 가 0 보다 큰 세션만 쓴다.

create function learning.session_has_answer(p_answers jsonb) returns boolean
language sql immutable parallel safe as $$
  select pg_catalog.jsonb_typeof(p_answers) = 'object'
     and pg_catalog.jsonb_path_exists(p_answers, '$.* ? ((@.selectedOrds.type() == "array" && @.selectedOrds.size() > 0) || @.selectedOrd.type() != "null")')
$$;
revoke all on function learning.session_has_answer(jsonb) from public, anon;
grant execute on function learning.session_has_answer(jsonb) to authenticated, service_role;

create or replace function learning.practice_overview(p_subject uuid)
returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  empty constant jsonb := '[]'::jsonb;
begin
  -- 읽을 수 없는 과목: 아무것도 주지 않는다 (RLS 가 과목 행을 숨긴다)
  if not exists (select 1 from catalog.subjects s where s.id = p_subject) then
    return jsonb_build_object('counts', empty, 'attempt_counts', empty, 'round_scores', empty, 'progress', empty, 'sessions', empty,
      'hidden_unit_ids', empty, 'signed_in', (uid is not null));
  end if;

  if uid is null then
    return jsonb_build_object(
      'counts', (
        select coalesce(jsonb_agg(jsonb_build_object('unit_id', c.unit_id, 'n', c.n)), empty)
        from (select q.unit_id, count(*) as n from catalog.questions q where q.subject_id = p_subject and q.kind = 'normal' group by q.unit_id) c
      ),
      'attempt_counts', empty, 'round_scores', empty, 'progress', empty, 'sessions', empty,
      'hidden_unit_ids', empty, 'signed_in', false);
  end if;

  return (
    with q as materialized (
      select id, unit_id from catalog.questions where subject_id = p_subject and kind = 'normal'
    ),
    -- 채점된 풀이 = 정오가 정해졌거나 고른 선지가 있는 풀이 (unit_attempt_counts·unit_round_scores 와 같은 정의)
    graded as materialized (
      select q.unit_id, a.id, a.question_id, a.is_correct, a.created_at
      from q join learning.attempts a on a.question_id = q.id and a.user_id = uid
      where (a.is_correct is not null or exists (select 1 from learning.attempt_choices ac where ac.attempt_id = a.id))
    ),
    counts as (
      select unit_id, count(*) as n from q group by unit_id
    ),
    per_question as (
      select q.unit_id, q.id,
             count(g.id) as cnt,
             (array_agg(g.is_correct order by g.created_at desc) filter (where g.id is not null))[1] as latest_correct
      from q left join graded g on g.question_id = q.id
      group by q.unit_id, q.id
    ),
    attempt_counts as (
      select unit_id, cnt::int as attempts, count(*) as n, count(*) filter (where latest_correct) as n_correct
      from per_question group by unit_id, cnt
    ),
    rounds as (
      select unit_id, is_correct, row_number() over (partition by question_id order by created_at, id) as rn from graded
    ),
    round_scores as (
      select unit_id, rn::int as round_no, count(*) as n, count(*) filter (where is_correct) as n_correct
      from rounds group by unit_id, rn
    ),
    open_sessions as materialized (
      select s.id, s.title, s.position, s.question_ids, s.answers, s.updated_at
      from learning.quiz_sessions s
      where s.user_id = uid and s.subject_id = p_subject and s.finished = false
        and learning.session_has_answer(s.answers) -- 답한 문항이 있는 세션만 (답 0개 세션은 이어서 풀기·진행에 나오지 않는다)
    ),
    -- 진행: 답함 = 고른 선지 목록이 비어 있지 않음(새 모양) 또는 selectedOrd 가 있음(옛 모양). unit_progress 와 같은 정의
    session_questions as (
      select s.id as session_id, q.unit_id,
        (jsonb_typeof(s.answers -> q.id::text -> 'selectedOrds') = 'array' and s.answers -> q.id::text -> 'selectedOrds' <> '[]'::jsonb)
          or (s.answers -> q.id::text ->> 'selectedOrd') is not null as answered
      from open_sessions s cross join unnest(s.question_ids) as u(qid)
      join q on q.id = u.qid
    ),
    progress as (
      select session_id, unit_id, count(*) as covered, count(*) filter (where answered) as answered
      from session_questions group by session_id, unit_id
    ),
    recent as (
      select id, title, position, cardinality(question_ids) as total, updated_at
      from open_sessions order by updated_at desc limit 10
    ),
    -- 내가 숨긴 단원 중 이 과목 것 (RLS "hidden_items: select own" 도 자기 행만 보여 준다)
    hidden as (
      select h.target_id
      from learning.hidden_items h join catalog.units u on u.id = h.target_id and u.subject_id = p_subject
      where h.user_id = uid and h.kind = 'unit'
    )
    select jsonb_build_object(
      'counts', (select coalesce(jsonb_agg(jsonb_build_object('unit_id', unit_id, 'n', n)), empty) from counts),
      'attempt_counts', (select coalesce(jsonb_agg(jsonb_build_object('unit_id', unit_id, 'attempts', attempts, 'n', n, 'n_correct', n_correct)), empty) from attempt_counts),
      'round_scores', (select coalesce(jsonb_agg(jsonb_build_object('unit_id', unit_id, 'round_no', round_no, 'n', n, 'n_correct', n_correct)), empty) from round_scores),
      'progress', (select coalesce(jsonb_agg(jsonb_build_object('session_id', session_id, 'unit_id', unit_id, 'covered', covered, 'answered', answered)), empty) from progress),
      'sessions', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'position', position, 'total', total, 'updated_at', updated_at) order by updated_at desc), empty) from recent),
      'hidden_unit_ids', (select coalesce(jsonb_agg(target_id order by target_id), empty) from hidden),
      'signed_in', true
    )
  );
end
$$;

revoke execute on function learning.practice_overview(uuid) from public;
grant execute on function learning.practice_overview(uuid) to anon, authenticated, service_role;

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
    -- 답한 세션만 (case 로 "문항을 담음" 을 먼저 본다 — 그냥 and 로 이으면 플래너가 답 문서(jsonpath)를 모든 행에서 먼저 읽는다)
    and not exists (select 1 from learning.quiz_sessions qs where qs.user_id = v_uid and case when q.id = any (qs.question_ids) then learning.session_has_answer(qs.answers) else false end)
    and not exists (select 1 from learning.exam_sittings es where es.user_id = v_uid and q.id = any (es.question_ids));
  get diagnostics v_n = row_count;
  return v_n;
end $function$;

revoke all on function catalog.delete_unrecorded_questions(uuid[]) from public, anon, service_role;
grant execute on function catalog.delete_unrecorded_questions(uuid[]) to authenticated;

create or replace function curriculum.check_question_used(p_question uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from learning.attempts a where a.question_id = p_question)
      or exists (select 1 from learning.marks m where m.question_id = p_question)
      or exists (select 1 from learning.notes n where n.question_id = p_question)
      or exists (select 1 from catalog.collection_items ci where ci.question_id = p_question)
      or exists (select 1 from community.reports r where r.question_id = p_question)
      -- 답한 세션만 (case 로 "문항을 담음" 을 먼저 본다 — 그냥 and 로 이으면 플래너가 모든 사용자 세션의 답 문서(jsonpath)를 먼저 읽어 수십 배 느려진다)
      or exists (select 1 from learning.quiz_sessions qs where case when p_question = any(qs.question_ids) then learning.session_has_answer(qs.answers) else false end)
$$;

revoke all on function curriculum.check_question_used(uuid) from public, anon, authenticated;
