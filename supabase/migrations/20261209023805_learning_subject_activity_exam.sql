-- 과목 활동에 모의고사 응시(시작·제출)를 최근 시각으로 포함한다.
-- weak_count·attempt_count 의미는 그대로(응시는 세지 않음), last_at 만 greatest(풀이, 저장함, 응시). 반환 타입 변경 없음.
create or replace function learning.subject_activity(p_user uuid default null)
returns table (subject_id uuid, weak_count bigint, attempt_count bigint, last_at timestamptz) language sql stable set search_path = '' as $$
  with a as (
    select q.subject_id,
      count(*) filter (where at.is_correct = false or at.confused) as weak_count,
      count(*) as attempt_count, max(at.created_at) as last_at
    from learning.attempts at join catalog.questions q on q.id = at.question_id
    where at.user_id = (select learning.effective_user(p_user))
    group by q.subject_id
  ),
  m as (
    select q.subject_id, count(*) as saved_count, max(mk.at) as last_at
    from learning.marks mk join catalog.questions q on q.id = mk.question_id
    where mk.user_id = (select learning.effective_user(p_user)) and mk.kind = 'saved'
    group by q.subject_id
  ),
  e as (
    select es.subject_id, greatest(max(es.started_at), max(es.submitted_at)) as last_at
    from learning.exam_sittings es
    where es.user_id = (select learning.effective_user(p_user))
    group by es.subject_id
  ),
  am as (
    select coalesce(a.subject_id, m.subject_id) as subject_id,
      coalesce(a.weak_count, 0) + coalesce(m.saved_count, 0) as weak_count,
      coalesce(a.attempt_count, 0) as attempt_count,
      greatest(a.last_at, m.last_at) as last_at
    from a full join m on m.subject_id = a.subject_id
  )
  select coalesce(am.subject_id, e.subject_id), coalesce(am.weak_count, 0), coalesce(am.attempt_count, 0), greatest(am.last_at, e.last_at)
  from am full join e on e.subject_id = am.subject_id
$$;
