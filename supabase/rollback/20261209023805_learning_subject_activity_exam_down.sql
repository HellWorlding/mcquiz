-- 되돌리기: learning.subject_activity 를 응시 미포함 옛 정의(20261129100000_ddd_schemas.sql)로 되돌린다.
-- 실행: psql 또는 대시보드 SQL 편집기. 이어서 `npx supabase migration repair --status reverted 20261209023805` (이 마이그레이션 버전).
-- 다른 롤백과의 순서 제약 없음(함수 본문만 교체, 시그니처 동일).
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
  )
  select coalesce(a.subject_id, m.subject_id), coalesce(a.weak_count, 0) + coalesce(m.saved_count, 0), coalesce(a.attempt_count, 0), greatest(a.last_at, m.last_at)
  from a full join m on m.subject_id = a.subject_id
$$;
