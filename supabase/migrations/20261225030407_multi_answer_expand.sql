-- 복수 정답 1/12: 확장 마이그레이션 (PRD-multi-answer §4.1, 불변식 MA1·MA6·MA7·MA8).
-- 새 구조를 더하고 기존 값으로 채운다. 옛 열(questions.correct_choice·attempts.selected_ord·exam_answers.selected_ord)과
-- 기존 함수는 그대로 둔다. 옛 열 제거는 정리 단계(조각 12)에서 따로 한다.
--   catalog.choices.is_correct      선지 정답 표시(한 문항에 0개 이상). 정답 수·복수 여부는 저장하지 않고 계산한다(MA3).
--   learning.attempt_choices        풀이의 고른 선지(빈 집합 = 안 고름, 행 없음)
--   learning.exam_answer_choices    모의고사 답안의 고른 선지
-- ord 검사는 1~10 (캡틴 지시 2026-12-25: 선지 2~10개).
-- 인덱스: 새 표의 PK (attempt_id, ord)·(sitting_id, question_id, ord) 가 외래키 앞부분을 덮으므로 따로 만들지 않는다
-- (끼워 읽기·cascade·exists 세미조인 모두 PK 로 찾는다).

set local max_parallel_maintenance_workers = 0;
-- 잠금을 오래 기다리며 운영 요청을 줄 세우지 않는다. 못 잡으면 마이그레이션이 실패하고 배포가 멈춘다(다시 돌리면 된다).
set local lock_timeout = '5s';

-- 옛 열에 1~10 밖의 값이 있으면 새 표에 옮길 수 없다. 조용히 버리지 않고 멈춘다(MA8).
do $$
begin
  if exists (select 1 from learning.attempts a where a.selected_ord is not null and a.selected_ord not between 1 and 10) then
    raise exception 'learning.attempts.selected_ord 에 1~10 밖의 값이 있어 attempt_choices 로 옮길 수 없습니다';
  end if;
end $$;

-- 1. 선지 정답 표시 ------------------------------------------------------------
alter table catalog.choices add column is_correct boolean not null default false;
update catalog.choices c set is_correct = true
  from catalog.questions q
  where q.id = c.question_id and q.correct_choice = c.ord;

-- 2. 풀이의 고른 선지 ------------------------------------------------------------
create table learning.attempt_choices (
  attempt_id uuid not null references learning.attempts(id) on delete cascade,
  ord int not null check (ord between 1 and 10),
  primary key (attempt_id, ord)
);
insert into learning.attempt_choices (attempt_id, ord)
  select a.id, a.selected_ord from learning.attempts a where a.selected_ord is not null;

alter table learning.attempt_choices enable row level security;
-- 본인 풀이에 달린 행만 읽는다. 하위 질의는 상관이 없어 쿼리당 한 번 평가된다.
-- 직접 쓰기는 열지 않는다: 지금은 동기화 트리거(security definer)만 쓰고, 쓰기 경로는 조각 6 의 기록 함수와 함께 연다
-- (고른 ord 가 그 문항의 선지인지(MA4)는 그 함수가 검사한다).
create policy "attempt_choices: own read" on learning.attempt_choices for select to authenticated
  using (attempt_id in (select a.id from learning.attempts a where a.user_id = (select auth.uid())));
revoke all on learning.attempt_choices from anon, authenticated;
grant select on learning.attempt_choices to authenticated;
grant all on learning.attempt_choices to service_role;

-- 3. 모의고사 답안의 고른 선지 ----------------------------------------------------
create table learning.exam_answer_choices (
  sitting_id uuid not null,
  question_id uuid not null,
  ord int not null check (ord between 1 and 10),
  primary key (sitting_id, question_id, ord),
  foreign key (sitting_id, question_id) references learning.exam_answers(sitting_id, question_id) on delete cascade
);
insert into learning.exam_answer_choices (sitting_id, question_id, ord)
  select e.sitting_id, e.question_id, e.selected_ord from learning.exam_answers e where e.selected_ord is not null;

alter table learning.exam_answer_choices enable row level security;
-- exam_answers 와 같다: 본인 읽기만. 쓰기는 security definer 함수(exam_answer 등)로만.
create policy "exam_answer_choices: own read" on learning.exam_answer_choices for select to authenticated
  using (sitting_id in (select s.id from learning.exam_sittings s where s.user_id = (select auth.uid())));
revoke all on learning.exam_answer_choices from anon, authenticated;
grant select on learning.exam_answer_choices to authenticated;
grant all on learning.exam_answer_choices to service_role;

-- 4. 옛 경로 → 새 구조 동기화 (전환 기간 동안만. 정리 단계에서 지운다) ------------------------
-- 규칙(한 방향): 트랜잭션 끝(deferred)에 옛 열과 새 구조가 MA9 대응(새 구조가 정확히 1개면 그 ord, 아니면 null)으로
-- 맞으면 아무것도 하지 않고, 어긋나면 옛 열 값으로 새 구조를 다시 쓴다. 새 구조 쪽에는 트리거가 없어 왕복하지 않는다.
-- 새 경로(조각 4~7)의 약속: 같은 트랜잭션 안에서 새 구조를 쓰고 옛 열을 MA9 값으로 채운다 → 이 동기화는 아무 일도 하지 않는다.
-- 순서는 상관없다(트리거가 커밋 직전에 돈다).

create function catalog.sync_choices_from_correct_choice()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_q uuid;
  v_cc int;
  v_n int;
  v_one int;
begin
  -- 두 표에서 불린다. 갈래마다 다른 문장이라 안 쓰는 쪽 필드는 계획되지 않는다
  if tg_table_name = 'questions' then
    v_q := new.id;
  else
    v_q := new.question_id;
  end if;
  select q.correct_choice into v_cc from catalog.questions q where q.id = v_q;
  if not found then
    return null;
  end if;
  select count(*), min(c.ord) into v_n, v_one from catalog.choices c where c.question_id = v_q and c.is_correct;
  if (case when v_n = 1 then v_one end) is not distinct from v_cc then
    return null;
  end if;
  update catalog.choices c set is_correct = coalesce(c.ord = v_cc, false)
  where c.question_id = v_q and c.is_correct is distinct from coalesce(c.ord = v_cc, false);
  return null;
end $$;
revoke execute on function catalog.sync_choices_from_correct_choice() from public, anon, authenticated;

-- 관리자가 correct_choice 만 바꾸는 update
create constraint trigger questions_sync_choices
  after update of correct_choice on catalog.questions
  deferrable initially deferred for each row
  when (old.correct_choice is distinct from new.correct_choice)
  execute function catalog.sync_choices_from_correct_choice();
-- 옛 반입: 문항을 correct_choice 와 함께 넣은 뒤 선지를 is_correct 없이 넣는 insert
create constraint trigger choices_sync_correct
  after insert on catalog.choices
  deferrable initially deferred for each row
  execute function catalog.sync_choices_from_correct_choice();

create function learning.sync_attempt_choices_from_selected_ord()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_sel int;
  v_n int;
  v_one int;
begin
  select a.selected_ord into v_sel from learning.attempts a where a.id = new.id;
  if not found then
    return null;
  end if;
  select count(*), min(c.ord) into v_n, v_one from learning.attempt_choices c where c.attempt_id = new.id;
  if (case when v_n = 1 then v_one end) is not distinct from v_sel then
    return null;
  end if;
  delete from learning.attempt_choices c where c.attempt_id = new.id;
  if v_sel is not null then
    insert into learning.attempt_choices (attempt_id, ord) values (new.id, v_sel);
  end if;
  return null;
end $$;
revoke execute on function learning.sync_attempt_choices_from_selected_ord() from public, anon, authenticated;

-- 옛 풀이 기록(selected_ord 만 넣는 insert)·exam_finalize 의 attempts 복사
create constraint trigger attempts_sync_choices
  after insert or update of selected_ord on learning.attempts
  deferrable initially deferred for each row
  execute function learning.sync_attempt_choices_from_selected_ord();

create function learning.sync_exam_answer_choices_from_selected_ord()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_sel int;
  v_n int;
  v_one int;
begin
  select e.selected_ord into v_sel from learning.exam_answers e
  where e.sitting_id = new.sitting_id and e.question_id = new.question_id;
  if not found then
    return null;
  end if;
  select count(*), min(c.ord) into v_n, v_one from learning.exam_answer_choices c
  where c.sitting_id = new.sitting_id and c.question_id = new.question_id;
  if (case when v_n = 1 then v_one end) is not distinct from v_sel then
    return null;
  end if;
  delete from learning.exam_answer_choices c where c.sitting_id = new.sitting_id and c.question_id = new.question_id;
  if v_sel is not null then
    insert into learning.exam_answer_choices (sitting_id, question_id, ord) values (new.sitting_id, new.question_id, v_sel);
  end if;
  return null;
end $$;
revoke execute on function learning.sync_exam_answer_choices_from_selected_ord() from public, anon, authenticated;

-- 옛 exam_answer(p_ord) 의 upsert
create constraint trigger exam_answers_sync_choices
  after insert or update of selected_ord on learning.exam_answers
  deferrable initially deferred for each row
  execute function learning.sync_exam_answer_choices_from_selected_ord();

-- 5. 이관 동치 검사 (MA8): 새 구조가 옛 열과 하나라도 다르면 멈춘다 -----------------------------
-- (예: 없는 선지 번호를 가리키는 correct_choice 는 정답 표시 0개가 되어 여기서 걸린다)
do $$
declare
  v_q bigint;
  v_a bigint;
  v_e bigint;
begin
  select count(*) into v_q from catalog.questions q
  where array(select c.ord from catalog.choices c where c.question_id = q.id and c.is_correct order by c.ord)
        is distinct from (case when q.correct_choice is null then '{}'::int[] else array[q.correct_choice] end);
  select count(*) into v_a from learning.attempts a
  where array(select c.ord from learning.attempt_choices c where c.attempt_id = a.id order by c.ord)
        is distinct from (case when a.selected_ord is null then '{}'::int[] else array[a.selected_ord] end);
  select count(*) into v_e from learning.exam_answers e
  where array(select c.ord from learning.exam_answer_choices c where c.sitting_id = e.sitting_id and c.question_id = e.question_id order by c.ord)
        is distinct from (case when e.selected_ord is null then '{}'::int[] else array[e.selected_ord] end);
  if v_q + v_a + v_e > 0 then
    raise exception '이관 동치 검사 실패: 문항 % · 풀이 % · 답안 % 건이 옛 열과 다릅니다', v_q, v_a, v_e;
  end if;
end $$;
