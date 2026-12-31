-- 되돌리기(수동 실행): 20261230112356_answered_sessions — 세 함수를 원래 본문으로 되돌리고 learning.session_has_answer 를 지운다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261230112356_answered_sessions_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261230112356
-- 앱과의 순서: 상관없다(함수 모양이 같다). 다만 앱이 화면을 열 때 세션을 만들므로, 이것만 되돌리면 답 0개 세션이 "이어서 풀기" 목록에 다시 나오고
--   열기만 한 내 세트 문항·확인 문항이 다시 "사용함" 으로 막힌다.
-- 잃는 것: 데이터는 잃지 않는다(함수만).
begin;
set local lock_timeout = '5s';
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
    and not exists (select 1 from learning.quiz_sessions qs where qs.user_id = v_uid and q.id = any (qs.question_ids))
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
      or exists (select 1 from learning.quiz_sessions qs where p_question = any(qs.question_ids))
$$;

revoke all on function curriculum.check_question_used(uuid) from public, anon, authenticated;

drop function if exists learning.session_has_answer(jsonb);
commit;
