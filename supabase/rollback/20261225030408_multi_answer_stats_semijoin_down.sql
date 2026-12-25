-- 되돌리기(수동 실행): 복수 정답 3/12 통계 SQL 전환. 다섯 함수를 옛 정의(selected_ord 판정)로 되돌린다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261225030408_multi_answer_stats_semijoin_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261225030408
-- 순서: 확장 마이그레이션(20261225030407_multi_answer_expand_down.sql)보다 **먼저** 실행한다 — 이 함수들이 attempt_choices 를 읽는다.
--       뒤 조각(6 풀이 기록·7 모의고사 답안)이 selected_ord 를 비운 복수 선택 풀이를 쓰고 있다면 그 조각을 먼저 되돌린다.
-- 잃는 것: 없음(함수 정의만 바뀐다). 다만 고른 선지가 2개 이상인 풀이(selected_ord = null)는 옛 판정으로 다시 "안 푼 것" 이 된다.
begin;
CREATE OR REPLACE FUNCTION learning.question_stats(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(question_id uuid, unit_id uuid, set_id uuid, tags text[], topic text, difficulty text, trap_types text[], attempt_count integer, wrong_count integer, last_correct boolean, last_graded_at timestamp with time zone, wrong_after boolean, confused_after boolean, saved boolean, last_weak_at timestamp with time zone, kind text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with q as (select id, unit_id, set_id, tags, topic, difficulty, trap_types, kind from catalog.questions where subject_id = p_subject),
  d as (select m.question_id, m.at from learning.marks m join q on q.id = m.question_id where m.user_id = (select learning.effective_user(p_user)) and m.kind = 'dismissed'),
  sv as (select m.question_id, m.at from learning.marks m join q on q.id = m.question_id where m.user_id = (select learning.effective_user(p_user)) and m.kind = 'saved'),
  a as (select a.* from learning.attempts a join q on q.id = a.question_id where a.user_id = (select learning.effective_user(p_user))),
  graded as (
    select question_id,
      count(*) filter (where (selected_ord is not null or is_correct is not null)) as cnt,
      count(*) filter (where is_correct = false) as wrong,
      (array_agg(is_correct order by created_at desc) filter (where (selected_ord is not null or is_correct is not null) and is_correct is not null))[1] as last_correct,
      max(created_at) filter (where (selected_ord is not null or is_correct is not null)) as last_graded_at
    from a group by question_id
  ),
  weak as (
    select a.question_id,
      bool_or(a.is_correct = false and (d.at is null or a.created_at > d.at)) as wrong_after,
      -- D-013: 헷갈림은 "가장 최근 풀이(빼기 이후)" 의 값. 끄면 그 뒤로는 꺼진다 (bool_or 였을 때는 한 번 켜면 영원히 켜짐)
      coalesce((array_agg(a.confused order by a.created_at desc, a.id desc) filter (where d.at is null or a.created_at > d.at))[1], false) as confused_after,
      max(a.created_at) filter (where (a.is_correct = false or a.confused) and (d.at is null or a.created_at > d.at)) as last_weak_at
    from a left join d on d.question_id = a.question_id
    group by a.question_id
  ),
  ids as (select question_id from graded union select question_id from weak union select question_id from sv)
  select i.question_id, q.unit_id, q.set_id, q.tags, q.topic, q.difficulty, q.trap_types,
    coalesce(g.cnt, 0)::int, coalesce(g.wrong, 0)::int, g.last_correct, g.last_graded_at,
    coalesce(w.wrong_after, false), coalesce(w.confused_after, false),
    (s.question_id is not null and (dd.at is null or s.at > dd.at)) as saved,
    greatest(w.last_weak_at, case when s.question_id is not null and (dd.at is null or s.at > dd.at) then s.at end),
    q.kind
  from ids i
  join q on q.id = i.question_id
  left join graded g on g.question_id = i.question_id
  left join weak w on w.question_id = i.question_id
  left join sv s on s.question_id = i.question_id
  left join d dd on dd.question_id = i.question_id
$function$;

CREATE OR REPLACE FUNCTION learning.unit_attempt_counts(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(unit_id uuid, attempts integer, n bigint, n_correct bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with q as (select id, unit_id from catalog.questions where subject_id = p_subject and kind = 'normal'),
  c as (
    select q.unit_id, q.id,
           count(a.id) filter (where (a.selected_ord is not null or a.is_correct is not null)) as cnt,
           (array_agg(a.is_correct order by a.created_at desc) filter (where (a.selected_ord is not null or a.is_correct is not null)))[1] as latest_correct
    from q left join learning.attempts a on a.question_id = q.id and a.user_id = (select learning.effective_user(p_user))
    group by q.unit_id, q.id
  )
  select c.unit_id, c.cnt::int, count(*), count(*) filter (where c.latest_correct) from c group by c.unit_id, c.cnt
$function$;

CREATE OR REPLACE FUNCTION learning.unit_round_scores(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(unit_id uuid, round_no integer, n bigint, n_correct bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with q as (select id, unit_id from catalog.questions where subject_id = p_subject and kind = 'normal'),
  a as (
    select q.unit_id, a.is_correct, row_number() over (partition by a.question_id order by a.created_at, a.id) as rn
    from q join learning.attempts a on a.question_id = q.id and a.user_id = (select learning.effective_user(p_user))
    where (a.selected_ord is not null or a.is_correct is not null)
  )
  select a.unit_id, a.rn::int, count(*), count(*) filter (where a.is_correct) from a group by a.unit_id, a.rn
$function$;

CREATE OR REPLACE FUNCTION learning.unsolved_questions(p_subject uuid, p_user uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, unit_id uuid, set_id uuid, tags text[])
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select q.id, q.unit_id, q.set_id, q.tags
  from catalog.questions q
  where q.subject_id = p_subject and q.kind = 'normal'
    and not exists (select 1 from learning.attempts a where a.user_id = (select learning.effective_user(p_user)) and a.question_id = q.id and a.selected_ord is not null)
$function$;

CREATE OR REPLACE FUNCTION learning.finish_check_round(p_lesson uuid)
 RETURNS learning.lesson_progress
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := (select auth.uid());
  v_subject uuid;
  r learning.lesson_progress;
  n_q int;
  n_graded int;
  n_correct int;
  v_latest timestamptz;
  v_oldest timestamptz;
begin
  v_subject := learning.lesson_subject_for_caller(p_lesson);
  select count(*) into n_q from catalog.questions q where q.lesson_id = p_lesson and q.kind = 'check';
  if n_q = 0 then
    raise exception 'no_check_questions' using errcode = '22023';
  end if;
  insert into learning.lesson_progress (user_id, lesson_id, subject_id) values (uid, p_lesson, v_subject)
  on conflict (user_id, lesson_id) do nothing;
  select * into r from learning.lesson_progress where user_id = uid and lesson_id = p_lesson for update;
  if r.completed_at is not null then
    return r; -- 수료는 되돌리지 않고 더 세지도 않는다
  end if;

  -- 문항마다 가장 최근 채점된 풀이로 정답 수를 세고, 채점된 풀이 중 가장 늦은 시각을 구한다
  select count(*), count(*) filter (where t.is_correct is true) into n_graded, n_correct from (
    select distinct on (a.question_id) a.is_correct
    from learning.attempts a
    join catalog.questions q on q.id = a.question_id and q.lesson_id = p_lesson and q.kind = 'check'
    where a.user_id = uid and (a.selected_ord is not null or a.is_correct is not null)
    order by a.question_id, a.created_at desc, a.id desc
  ) t;
  select max(a.created_at) into v_latest
  from learning.attempts a
  join catalog.questions q on q.id = a.question_id and q.lesson_id = p_lesson and q.kind = 'check'
  where a.user_id = uid and (a.selected_ord is not null or a.is_correct is not null);
  -- 문항별 가장 최근 채점 풀이 시각 중 가장 이른 것: 이게 지난 바퀴보다 늦어야 모든 문항에 새 풀이가 있는 것
  select min(t.m) into v_oldest from (
    select max(a.created_at) as m
    from learning.attempts a
    join catalog.questions q on q.id = a.question_id and q.lesson_id = p_lesson and q.kind = 'check'
    where a.user_id = uid and (a.selected_ord is not null or a.is_correct is not null)
    group by a.question_id
  ) t;

  if n_graded = n_q and v_oldest > coalesce(r.last_round_at, '-infinity'::timestamptz) then
    r.check_rounds := r.check_rounds + 1;
    r.last_round_at := v_latest;
  end if;
  update learning.lesson_progress
     set check_rounds = r.check_rounds, last_round_at = r.last_round_at, updated_at = now(),
         completed_at = case when n_graded = n_q and (n_correct = n_q or r.check_rounds >= 5) then now() end,
         completed_reason = case when n_graded = n_q and n_correct = n_q then 'all_correct'
                                 when n_graded = n_q and r.check_rounds >= 5 then 'repeat5' end
   where user_id = uid and lesson_id = p_lesson
  returning * into r;
  return r;
end $function$;

commit;
