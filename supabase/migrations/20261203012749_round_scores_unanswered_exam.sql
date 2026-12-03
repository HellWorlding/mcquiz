-- D-033 ①: 모의고사에서 안 푼 문항의 풀이 기록(selected_ord null · is_correct false)도 회독에 넣는다.
-- 전에는 selected_ord 가 있는 풀이만 세어 "1회독 7/16"(답한 16) 이었다. 이제 채점된 문항 전부라 "7/40"(시험지 40).
-- 채점된 풀이 = selected_ord 가 있거나 is_correct 가 정해진 것 (question_stats 20261202081834 와 같은 조건).
-- 헷갈림만 표시한 일반 풀이(둘 다 null)는 여전히 제외. 일반 퀴즈는 안 푼 기록을 남기지 않으므로 값이 바뀌지 않는다.
-- 시그니처·반환 열은 그대로 — create or replace 라 권한(grant)도 유지, 타입 재생성 불필요.

-- 문항별 "몇 번 풀었나" 분포
create or replace function learning.unit_attempt_counts(p_subject uuid, p_user uuid default null)
returns table (unit_id uuid, attempts integer, n bigint, n_correct bigint) language sql stable set search_path = '' as $$
  with q as (select id, unit_id from catalog.questions where subject_id = p_subject),
  c as (
    select q.unit_id, q.id,
           count(a.id) filter (where (a.selected_ord is not null or a.is_correct is not null)) as cnt,
           (array_agg(a.is_correct order by a.created_at desc) filter (where (a.selected_ord is not null or a.is_correct is not null)))[1] as latest_correct
    from q left join learning.attempts a on a.question_id = q.id and a.user_id = (select learning.effective_user(p_user))
    group by q.unit_id, q.id
  )
  select c.unit_id, c.cnt::int, count(*), count(*) filter (where c.latest_correct) from c group by c.unit_id, c.cnt
$$;

-- k회독 점수: 각 문항의 k번째 채점 풀이만 모아 단원별 정답률
create or replace function learning.unit_round_scores(p_subject uuid, p_user uuid default null)
returns table (unit_id uuid, round_no integer, n bigint, n_correct bigint) language sql stable set search_path = '' as $$
  with q as (select id, unit_id from catalog.questions where subject_id = p_subject),
  a as (
    select q.unit_id, a.is_correct, row_number() over (partition by a.question_id order by a.created_at, a.id) as rn
    from q join learning.attempts a on a.question_id = q.id and a.user_id = (select learning.effective_user(p_user))
    where (a.selected_ord is not null or a.is_correct is not null)
  )
  select a.unit_id, a.rn::int, count(*), count(*) filter (where a.is_correct) from a group by a.unit_id, a.rn
$$;
