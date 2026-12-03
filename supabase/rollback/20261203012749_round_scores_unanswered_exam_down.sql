-- 롤백: 20261203012749_round_scores_unanswered_exam 를 되돌린다 — unit_attempt_counts·unit_round_scores 를 20261129100000_ddd_schemas 본문(selected_ord is not null 만)으로.
-- 되돌리면 모의고사 안 푼 문항은 다시 회독 분모에서 빠진다("7/16"). 데이터는 건드리지 않는다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261203012749_round_scores_unanswered_exam_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261203012749 --linked`(캡틴 실행)
begin;

create or replace function learning.unit_attempt_counts(p_subject uuid, p_user uuid default null)
returns table (unit_id uuid, attempts integer, n bigint, n_correct bigint) language sql stable set search_path = '' as $$
  with q as (select id, unit_id from catalog.questions where subject_id = p_subject),
  c as (
    select q.unit_id, q.id,
           count(a.id) filter (where a.selected_ord is not null) as cnt,
           (array_agg(a.is_correct order by a.created_at desc) filter (where a.selected_ord is not null))[1] as latest_correct
    from q left join learning.attempts a on a.question_id = q.id and a.user_id = (select learning.effective_user(p_user))
    group by q.unit_id, q.id
  )
  select c.unit_id, c.cnt::int, count(*), count(*) filter (where c.latest_correct) from c group by c.unit_id, c.cnt
$$;

create or replace function learning.unit_round_scores(p_subject uuid, p_user uuid default null)
returns table (unit_id uuid, round_no integer, n bigint, n_correct bigint) language sql stable set search_path = '' as $$
  with q as (select id, unit_id from catalog.questions where subject_id = p_subject),
  a as (
    select q.unit_id, a.is_correct, row_number() over (partition by a.question_id order by a.created_at, a.id) as rn
    from q join learning.attempts a on a.question_id = q.id and a.user_id = (select learning.effective_user(p_user))
    where a.selected_ord is not null
  )
  select a.unit_id, a.rn::int, count(*), count(*) filter (where a.is_correct) from a group by a.unit_id, a.rn
$$;

commit;
