-- 학습 모드 9/19 (D-049): 레슨 진도와 수료 — learning.lesson_progress + 기록·수료 함수.
-- 읽기: 본인 행만(그 과목을 지금도 읽을 수 있을 때). 쓰기: 클라이언트 직접 쓰기 없음 — 아래 두 함수로만(definer).
--   · learning.record_lesson_page(레슨, 쪽, 전체 쪽 수): 읽은 쪽 기록. 확인 문항이 없는 레슨은 마지막 쪽에서 수료('read').
--   · learning.finish_check_round(레슨): 개념 확인 한 바퀴를 마쳤다고 알림. 서버가 attempts 로 검증해 세고, 수료를 판정한다.
--       - 한 바퀴 인정: 레슨의 모든 확인 문항에 지난 바퀴 이후의 새 채점 풀이가 있을 때(첫 바퀴도 같은 기준. 같은 풀이로 두 번 세지 않고, 문항 하나만 반복해서는 늘지 않는다)
--       - 수료: 문항마다 가장 최근 채점 답이 전부 정답이면 'all_correct', 아니면 인정된 바퀴가 5 이상이면 'repeat5'. 한 번 수료하면 되돌리지 않는다.
-- 레슨을 읽을 수 없으면(없는 레슨·제한 과목·초안인데 편집자 아님) 모두 lesson_not_found 로 같게 거부한다.
-- 롤백: supabase/rollback/<이 파일 이름>_down.sql

create table learning.lesson_progress (
  user_id uuid not null default auth.uid() references access.profiles(id) on delete cascade,
  lesson_id uuid not null,
  subject_id uuid not null,
  last_page int not null default 1 check (last_page >= 1),
  max_page int not null default 1,
  page_count int not null default 1 check (page_count between 1 and 500),
  check_rounds int not null default 0 check (check_rounds >= 0),
  last_round_at timestamptz, -- 마지막으로 인정한 바퀴가 쓴 가장 최근 풀이 시각
  completed_at timestamptz,
  completed_reason text check (completed_reason in ('all_correct', 'repeat5', 'read')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_id),
  constraint lesson_progress_pages_check check (max_page >= last_page and max_page <= page_count),
  constraint lesson_progress_completed_check check ((completed_at is null) = (completed_reason is null)),
  -- 과목이 레슨의 과목과 같도록. 레슨이 지워지면 진도도 지운다
  constraint lesson_progress_lesson_fk foreign key (lesson_id, subject_id)
    references curriculum.lessons (id, subject_id) on delete cascade
);
comment on table learning.lesson_progress is '레슨 진도: 읽은 쪽·개념 확인 바퀴 수·수료. 쓰기는 record_lesson_page·finish_check_round 로만';
create index lesson_progress_subject_idx on learning.lesson_progress (user_id, subject_id);

alter table learning.lesson_progress enable row level security;
revoke all on learning.lesson_progress from anon, public, authenticated;
grant select on learning.lesson_progress to authenticated;
grant all on learning.lesson_progress to service_role;
create policy "lesson_progress: own read" on learning.lesson_progress for select to authenticated
  using (user_id = (select auth.uid()) and subject_id in (select access.readable_subject_ids()));

-- 내부: 호출자가 이 레슨을 읽을 수 있으면 과목 id 를, 아니면 lesson_not_found. 로그인 필요.
create function learning.lesson_subject_for_caller(p_lesson uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select l.subject_id into v from curriculum.lessons l
  where l.id = p_lesson
    and l.subject_id in (select access.readable_subject_ids())
    and (l.status = 'published' or l.subject_id in (select curriculum.editable_subject_ids()));
  if v is null then
    raise exception 'lesson_not_found' using errcode = 'P0002';
  end if;
  return v;
end $$;
revoke all on function learning.lesson_subject_for_caller(uuid) from public, anon, authenticated;

create function learning.record_lesson_page(p_lesson uuid, p_page int, p_page_count int)
returns learning.lesson_progress
language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  v_subject uuid;
  r learning.lesson_progress;
begin
  v_subject := learning.lesson_subject_for_caller(p_lesson);
  if p_page is null or p_page_count is null or p_page_count not between 1 and 500 or p_page not between 1 and p_page_count then
    raise exception 'invalid_page' using errcode = '22023';
  end if;
  insert into learning.lesson_progress as lp (user_id, lesson_id, subject_id, last_page, max_page, page_count)
  values (uid, p_lesson, v_subject, p_page, p_page, p_page_count)
  on conflict (user_id, lesson_id) do update
    set last_page = excluded.last_page,
        max_page = least(greatest(lp.max_page, excluded.max_page), excluded.page_count),
        page_count = excluded.page_count,
        updated_at = now()
  returning * into r;
  -- 개념 확인 문항이 없는 레슨은 마지막 쪽에 닿으면 수료
  if r.completed_at is null and p_page = p_page_count
     and not exists (select 1 from catalog.questions q where q.lesson_id = p_lesson and q.kind = 'check') then
    update learning.lesson_progress set completed_at = now(), completed_reason = 'read'
    where user_id = uid and lesson_id = p_lesson returning * into r;
  end if;
  return r;
end $$;

create function learning.finish_check_round(p_lesson uuid)
returns learning.lesson_progress
language plpgsql volatile security definer set search_path = '' as $$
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
end $$;

revoke all on function learning.record_lesson_page(uuid, int, int), learning.finish_check_round(uuid) from public, anon;
grant execute on function learning.record_lesson_page(uuid, int, int), learning.finish_check_round(uuid) to authenticated, service_role;
