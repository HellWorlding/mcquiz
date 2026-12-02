-- 모의고사: 응시(exam_sittings)·답안(exam_answers). learning 스키마.
-- 읽기는 본인만(RLS). 쓰기 정책은 없다 — 시작·답안 저장·제출 확정은 아래 security definer 함수로만 한다.
-- 채점(정답 비교)은 SQL 에서 하지 않는다. 제출 함수는 use case 가 계산한 결과를 받아 한 번만 확정한다.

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
  score jsonb,
  created_at timestamptz not null default now(),
  constraint exam_sittings_submit_pair check ((submitted_at is null) = (submit_reason is null))
);
create index exam_sittings_user_subject_idx on learning.exam_sittings (user_id, subject_id, created_at desc);
create index exam_sittings_open_idx on learning.exam_sittings (user_id) where submitted_at is null;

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
    exists (select 1 from learning.exam_sittings s where s.id = sitting_id and s.user_id = (select auth.uid()))
  );

-- 기본 권한(스키마 default privileges)이 authenticated 에 all 을 주므로 쓰기 권한을 명시적으로 걷는다.
revoke all on learning.exam_sittings, learning.exam_answers from anon, authenticated;
grant select on learning.exam_sittings, learning.exam_answers to authenticated;
grant all on learning.exam_sittings, learning.exam_answers to service_role;

-- 시작: 읽을 수 있는 과목만(ME12). 같은 사용자·과목·paper_ref 의 미제출 응시가 있으면 그 id 를 돌려준다.
-- 마감이 지난 미제출 응시도 그대로 돌려준다 — timeout 확정(ME6)은 호출 쪽(use case)이 exam_submit 으로 한다.
create function learning.exam_start(
  p_subject uuid, p_title text, p_paper_kind text, p_paper_ref jsonb, p_question_ids uuid[], p_duration_sec int
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_ref jsonb := coalesce(p_paper_ref, '{}'::jsonb);
  v_id uuid;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다' using errcode = '42501';
  end if;
  if p_subject is null or not exists (select 1 from access.readable_subject_ids() r where r = p_subject) then
    raise exception '이 과목의 모의고사를 시작할 수 없습니다' using errcode = '42501';
  end if;
  if p_question_ids is null or cardinality(p_question_ids) = 0 then
    raise exception '시험지에 문항이 없습니다' using errcode = '22023';
  end if;
  if cardinality(p_question_ids) <> cardinality(array(select distinct unnest(p_question_ids))) then
    raise exception '시험지에 같은 문항이 두 번 들어 있습니다' using errcode = '22023';
  end if;

  -- 같은 시험지 동시 시작 경합 방지
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_subject::text || ':' || v_ref::text, 0));

  select s.id into v_id from learning.exam_sittings s
  where s.user_id = v_uid and s.subject_id = p_subject and s.paper_ref = v_ref and s.submitted_at is null
  order by s.created_at desc limit 1;
  if v_id is not null then
    return v_id;
  end if;

  insert into learning.exam_sittings (user_id, subject_id, title, paper_kind, paper_ref, question_ids, duration_sec, total)
  values (v_uid, p_subject, p_title, p_paper_kind, v_ref, p_question_ids, p_duration_sec, cardinality(p_question_ids))
  returning id into v_id;
  return v_id;
end $$;

-- 답안 저장: 본인 · 미제출 · now() <= 마감 + 5초 유예 · 시험지 안 문항 · 선지 ord 1~5(또는 null)일 때만(ME4). 거부되면 기존 행은 그대로.
create function learning.exam_answer(p_sitting uuid, p_question uuid, p_ord int, p_confused boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_s learning.exam_sittings;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다' using errcode = '42501';
  end if;
  select * into v_s from learning.exam_sittings s where s.id = p_sitting and s.user_id = v_uid;
  if not found then
    raise exception '응시를 찾을 수 없습니다' using errcode = 'P0002';
  end if;
  if v_s.submitted_at is not null then
    raise exception '이미 제출한 응시입니다' using errcode = '22023';
  end if;
  -- 유예 5초: TS 도메인 EXAM_GRACE_SEC=5 와 같은 값
  if now() > v_s.started_at + make_interval(secs => v_s.duration_sec + 5) then
    raise exception '시험 시간이 끝났습니다' using errcode = '22023';
  end if;
  if p_question is null or not (p_question = any (v_s.question_ids)) then
    raise exception '시험지에 없는 문항입니다' using errcode = '22023';
  end if;
  if p_ord is not null and p_ord not between 1 and 5 then
    raise exception '선지 번호는 1~5 입니다' using errcode = '22023';
  end if;

  insert into learning.exam_answers as a (sitting_id, question_id, selected_ord, confused, answered_at)
  values (p_sitting, p_question, p_ord, coalesce(p_confused, false), now())
  on conflict (sitting_id, question_id) do update
    set selected_ord = excluded.selected_ord, confused = excluded.confused, answered_at = excluded.answered_at;
end $$;

-- 제출 확정: submitted_at is null 조건의 update 한 번(ME5). 이미 제출됐으면 기존 행을 그대로 돌려주고 아무것도 바꾸지 않는다.
-- reason 이 timeout 이거나 마감 + 5초 유예(TS EXAM_GRACE_SEC=5)를 넘었으면 submitted_at = 마감(started_at + duration_sec)·사유 timeout,
-- 아니면 now()·manual.
-- p_results = [{question_id, is_correct}] 는 use case 가 catalog 정답으로 계산한 값. 답안 행이 있는 문항만 갱신한다.
create function learning.exam_submit(p_sitting uuid, p_reason text, p_results jsonb, p_correct int, p_score jsonb)
returns learning.exam_sittings
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_s learning.exam_sittings;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in ('manual', 'timeout') then
    raise exception '제출 사유는 manual 또는 timeout 입니다' using errcode = '22023';
  end if;
  if p_results is not null and jsonb_typeof(p_results) <> 'array' then
    raise exception '채점 결과는 배열이어야 합니다' using errcode = '22023';
  end if;

  update learning.exam_sittings s
  set submitted_at = case when p_reason = 'timeout' or now() > s.started_at + make_interval(secs => s.duration_sec + 5)
                          then s.started_at + make_interval(secs => s.duration_sec) else now() end,
      submit_reason = case when p_reason = 'timeout' or now() > s.started_at + make_interval(secs => s.duration_sec + 5)
                           then 'timeout' else 'manual' end,
      correct_count = p_correct,
      score = p_score
  where s.id = p_sitting and s.user_id = v_uid and s.submitted_at is null
  returning s.* into v_s;

  if not found then
    select * into v_s from learning.exam_sittings s where s.id = p_sitting and s.user_id = v_uid;
    if not found then
      raise exception '응시를 찾을 수 없습니다' using errcode = 'P0002';
    end if;
    return v_s;
  end if;

  update learning.exam_answers a
  set is_correct = (r ->> 'is_correct')::boolean
  from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) r
  where a.sitting_id = p_sitting and a.question_id = (r ->> 'question_id')::uuid;

  return v_s;
end $$;

revoke all on function learning.exam_start(uuid, text, text, jsonb, uuid[], int) from public, anon;
revoke all on function learning.exam_answer(uuid, uuid, int, boolean) from public, anon;
revoke all on function learning.exam_submit(uuid, text, jsonb, int, jsonb) from public, anon;
grant execute on function learning.exam_start(uuid, text, text, jsonb, uuid[], int) to authenticated, service_role;
grant execute on function learning.exam_answer(uuid, uuid, int, boolean) to authenticated, service_role;
grant execute on function learning.exam_submit(uuid, text, jsonb, int, jsonb) to authenticated, service_role;
