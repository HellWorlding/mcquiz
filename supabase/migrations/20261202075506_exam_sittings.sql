-- 모의고사: 응시(exam_sittings)·답안(exam_answers). learning 스키마.
-- 읽기는 본인만(RLS). 쓰기 정책은 없다 — 시작·답안 저장·제출 확정은 아래 security definer 함수로만 한다.
-- 채점은 제출 확정(exam_finalize) 안에서 catalog.questions.correct_choice 를 읽어 한다(다른 스키마는 읽기만, 쓰기는 learning 만).
-- 시각은 잠금을 잡은 뒤의 clock_timestamp() 로 정한다 — 답안 저장과 제출이 경합해도 answered_at <= submitted_at (유예 구간 5초 제외).

create table learning.exam_sittings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references access.profiles(id) on delete cascade,
  subject_id uuid not null references catalog.subjects(id) on delete cascade,
  title text not null,
  paper_kind text not null check (paper_kind in ('fixed', 'drawn')),
  paper_ref jsonb not null default '{}'::jsonb,
  question_ids uuid[] not null check (cardinality(question_ids) > 0),
  duration_sec int not null check (duration_sec between 300 and 10800 and duration_sec % 300 = 0),
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  submit_reason text check (submit_reason in ('manual', 'timeout')),
  correct_count int,
  total int not null,
  created_at timestamptz not null default now(),
  constraint exam_sittings_submit_pair check ((submitted_at is null) = (submit_reason is null)),
  constraint exam_sittings_correct_range check (correct_count is null or correct_count between 0 and total)
);
create index exam_sittings_user_subject_idx on learning.exam_sittings (user_id, subject_id, created_at desc);
create index exam_sittings_open_idx on learning.exam_sittings (user_id) where submitted_at is null;

-- selected_ord 가 null 인 행은 "헷갈림만 표시" 로 남은 답안이다. 안 푼 문항(ME9) 판정은 행 존재가 아니라 selected_ord 기준.
create table learning.exam_answers (
  sitting_id uuid not null references learning.exam_sittings(id) on delete cascade,
  question_id uuid not null,
  selected_ord int check (selected_ord is null or selected_ord between 1 and 5),
  confused boolean not null default false,
  answered_at timestamptz not null default now(),
  is_correct boolean,
  primary key (sitting_id, question_id)
);

alter table learning.exam_sittings enable row level security;
alter table learning.exam_answers enable row level security;

create policy "exam_sittings: own read" on learning.exam_sittings
  for select to authenticated using (user_id = (select auth.uid()));
create policy "exam_answers: own read" on learning.exam_answers
  for select to authenticated using (
    sitting_id in (select s.id from learning.exam_sittings s where s.user_id = (select auth.uid()))
  );

-- 기본 권한(스키마 default privileges)이 authenticated 에 all 을 주므로 쓰기 권한을 명시적으로 걷는다.
revoke all on learning.exam_sittings, learning.exam_answers from anon, authenticated;
grant select on learning.exam_sittings, learning.exam_answers to authenticated;
grant all on learning.exam_sittings, learning.exam_answers to service_role;

-- 내부: 제출 확정 + 채점. 응시 행을 잠그고, 이미 제출됐으면 그대로 돌려준다(ME5).
-- 사유는 시각으로 정한다: 마감 이후면 timeout, 아니면 manual. submitted_at = least(지금, 마감).
-- 채점: is_correct = (selected_ord = correct_choice). 안 푼 문항(selected_ord null)·정답 미지정·삭제된 문항은 오답(false).
-- 소유 검사는 하지 않는다 — 호출하는 함수(exam_submit·exam_start)가 한다. 외부 execute 권한 없음.
create function learning.exam_finalize(p_sitting uuid)
returns learning.exam_sittings
language plpgsql security definer set search_path = '' as $$
declare
  v_s learning.exam_sittings;
  v_now timestamptz;
  v_deadline timestamptz;
  v_correct int;
begin
  select * into v_s from learning.exam_sittings s where s.id = p_sitting for update;
  if not found then
    raise exception '응시를 찾을 수 없습니다' using errcode = 'P0002';
  end if;
  if v_s.submitted_at is not null then
    return v_s;
  end if;
  v_now := clock_timestamp();
  v_deadline := v_s.started_at + make_interval(secs => v_s.duration_sec);

  update learning.exam_answers a
  set is_correct = coalesce((select a.selected_ord = q.correct_choice from catalog.questions q where q.id = a.question_id), false)
  where a.sitting_id = p_sitting;
  select count(*) into v_correct from learning.exam_answers a where a.sitting_id = p_sitting and a.is_correct;

  update learning.exam_sittings s
  set submitted_at = least(v_now, v_deadline),
      submit_reason = case when v_now >= v_deadline then 'timeout' else 'manual' end,
      correct_count = v_correct
  where s.id = p_sitting
  returning s.* into v_s;
  return v_s;
end $$;

-- 시작: 읽을 수 있는 과목(ME12). 새 응시는 그 과목 문항만, 중복·NULL 없이. 같은 사용자·과목·paper_ref 의 미제출 응시가 있으면
-- 마감 + 5초 유예 안이면 그 id 를, 지났으면 그 자리에서 timeout 확정(ME6)하고 새 응시를 만든다.
create function learning.exam_start(
  p_subject uuid, p_title text, p_paper_kind text, p_paper_ref jsonb, p_question_ids uuid[], p_duration_sec int
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_ref jsonb := coalesce(p_paper_ref, '{}'::jsonb);
  v_open learning.exam_sittings;
  v_id uuid;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다' using errcode = '42501';
  end if;
  if p_subject is null or not exists (select 1 from access.readable_subject_ids() r where r = p_subject) then
    raise exception '이 과목의 모의고사를 시작할 수 없습니다' using errcode = '42501';
  end if;
  -- 같은 시험지 동시 시작 경합 방지
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_subject::text || ':' || v_ref::text, 0));

  select * into v_open from learning.exam_sittings s
  where s.user_id = v_uid and s.subject_id = p_subject and s.paper_ref = v_ref and s.submitted_at is null
  order by s.created_at desc limit 1;
  if found then
    -- 유예 5초: TS 도메인 EXAM_GRACE_SEC=5 와 같은 값
    if clock_timestamp() <= v_open.started_at + make_interval(secs => v_open.duration_sec + 5) then
      return v_open.id;
    end if;
    perform learning.exam_finalize(v_open.id);
  end if;

  -- 문항 검사는 새로 만들 때만 — 이어 풀기는 응시 중 문항이 삭제돼도 열려야 한다(ME7)
  if p_question_ids is null or cardinality(p_question_ids) = 0 then
    raise exception '시험지에 문항이 없습니다' using errcode = '22023';
  end if;
  if array_position(p_question_ids, null) is not null then
    raise exception '시험지에 빈 문항 id 가 있습니다' using errcode = '22023';
  end if;
  if cardinality(p_question_ids) <> cardinality(array(select distinct unnest(p_question_ids))) then
    raise exception '시험지에 같은 문항이 두 번 들어 있습니다' using errcode = '22023';
  end if;
  if (select count(*) from catalog.questions q where q.id = any (p_question_ids) and q.subject_id = p_subject) <> cardinality(p_question_ids) then
    raise exception '시험지에 이 과목 문항이 아닌 것이 있습니다' using errcode = '22023';
  end if;

  insert into learning.exam_sittings (user_id, subject_id, title, paper_kind, paper_ref, question_ids, duration_sec, total)
  values (v_uid, p_subject, p_title, p_paper_kind, v_ref, p_question_ids, p_duration_sec, cardinality(p_question_ids))
  returning id into v_id;
  return v_id;
end $$;

-- 답안 저장: 본인 · 미제출 · 지금 <= 마감 + 5초 유예 · 시험지 안 문항 · 선지 ord 1~5(또는 null)일 때만(ME4).
-- 응시 행을 for update 로 잠근 뒤 검사한다 — 제출 중이면 기다렸다가 제출된 행을 보고 거부된다. 거부되면 기존 행은 그대로.
-- p_confused 가 null 이면 기존 헷갈림 표시를 유지한다.
create function learning.exam_answer(p_sitting uuid, p_question uuid, p_ord int, p_confused boolean default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_s learning.exam_sittings;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다' using errcode = '42501';
  end if;
  select * into v_s from learning.exam_sittings s where s.id = p_sitting and s.user_id = v_uid for update;
  if not found then
    raise exception '응시를 찾을 수 없습니다' using errcode = 'P0002';
  end if;
  if v_s.submitted_at is not null then
    raise exception '이미 제출한 응시입니다' using errcode = '22023';
  end if;
  -- 유예 5초: TS 도메인 EXAM_GRACE_SEC=5 와 같은 값
  if clock_timestamp() > v_s.started_at + make_interval(secs => v_s.duration_sec + 5) then
    raise exception '시험 시간이 끝났습니다' using errcode = '22023';
  end if;
  if p_question is null or not (p_question = any (v_s.question_ids)) then
    raise exception '시험지에 없는 문항입니다' using errcode = '22023';
  end if;
  if p_ord is not null and p_ord not between 1 and 5 then
    raise exception '선지 번호는 1~5 입니다' using errcode = '22023';
  end if;

  insert into learning.exam_answers as a (sitting_id, question_id, selected_ord, confused, answered_at)
  values (p_sitting, p_question, p_ord, coalesce(p_confused, false), clock_timestamp())
  on conflict (sitting_id, question_id) do update
    set selected_ord = excluded.selected_ord, confused = coalesce(p_confused, a.confused), answered_at = excluded.answered_at;
end $$;

-- 제출: 본인 응시만. 확정·채점은 exam_finalize. p_reason 은 검증만 하고 사유는 시각으로 정한다
-- (일찍 온 timeout 은 manual 로, 마감 뒤 manual 은 timeout 으로).
create function learning.exam_submit(p_sitting uuid, p_reason text)
returns learning.exam_sittings
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('manual', 'timeout') then
    raise exception '제출 사유는 manual 또는 timeout 입니다' using errcode = '22023';
  end if;
  if not exists (select 1 from learning.exam_sittings s where s.id = p_sitting and s.user_id = v_uid) then
    raise exception '응시를 찾을 수 없습니다' using errcode = 'P0002';
  end if;
  return learning.exam_finalize(p_sitting);
end $$;

revoke all on function learning.exam_finalize(uuid) from public, anon, authenticated, service_role;
revoke all on function learning.exam_start(uuid, text, text, jsonb, uuid[], int) from public, anon, service_role;
revoke all on function learning.exam_answer(uuid, uuid, int, boolean) from public, anon, service_role;
revoke all on function learning.exam_submit(uuid, text) from public, anon, service_role;
grant execute on function learning.exam_start(uuid, text, text, jsonb, uuid[], int) to authenticated;
grant execute on function learning.exam_answer(uuid, uuid, int, boolean) to authenticated;
grant execute on function learning.exam_submit(uuid, text) to authenticated;
