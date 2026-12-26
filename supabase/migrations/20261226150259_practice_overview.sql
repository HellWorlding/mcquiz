-- 문제 풀기 과목 화면(/learn/practice/[id])의 숫자를 DB 함수 한 번으로 준다 (2026-12-26 결정: 과목 화면은 단원 목록 + SQL 에서 센 숫자).
-- 예전에는 화면이 RPC·조회 5개(question_counts_by_unit, unit_attempt_counts, unit_progress, unit_round_scores, quiz_sessions)를 따로 보냈다.
-- learning.practice_overview 는 같은 값을 JSON 하나로 돌려준다. 키와 행 모양은 옛 RPC 의 행 모양 그대로다:
--   counts         [{unit_id, n}]                              = catalog.question_counts_by_unit
--   attempt_counts [{unit_id, attempts, n, n_correct}]         = learning.unit_attempt_counts
--   round_scores   [{unit_id, round_no, n, n_correct}]         = learning.unit_round_scores
--   progress       [{session_id, unit_id, covered, answered}]  = learning.unit_progress
--   sessions       [{id, title, position, total, updated_at}]  = 끝내지 않은 내 퀴즈 최근 10개 (question_ids 배열은 보내지 않고 개수만)
--   hidden_unit_ids [uuid]                                     = 이 과목에서 내가 숨긴 단원(D-053, 직접 숨긴 것만. 하위 펼치기는 앱이 단원 트리로)
--   signed_in       boolean                                    = 로그인한 요청인가(auth.uid() 가 있음). 화면의 숨기기 단추를 정한다
--   그래서 이 화면은 사용자 조회(auth.getUser + 프로필)를 기다리지 않는다.
-- 읽기 모델 함수라 catalog 를 읽는다(쓰기 없음). security invoker: 호출한 사용자 권한으로 돌아 RLS 가 그대로 적용된다.
--   읽을 수 없는 과목(제한 과목의 비회원, 게스트의 비공개 과목)은 모든 목록이 빈 값이다.
--   게스트(anon)는 learning 표 권한이 없으므로 문항 수만 센다 (plpgsql 은 실행하는 문장만 권한을 검사한다).
-- 옛 RPC 는 다른 화면이 쓰므로 그대로 둔다 (확장 → 전환).
create function learning.practice_overview(p_subject uuid)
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
