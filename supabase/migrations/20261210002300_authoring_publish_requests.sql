-- 사용자 생성 20/40: authoring.publish_requests — 개인 세트를 공개 과목에 올려 달라는 요청(공개 = 관리자 승인, 갈림길 C-b).
-- 소유자: 자기 요청 읽기·생성(대기 상태로만). 관리자: 전체 읽기·검토(대기 → 승인/반려 한 번). 그 외는 0행.
-- UG3: 대기 중인 요청이 있는 세트에 한해 관리자가 그 세트 본문(question_sets·questions, 선지는 questions 를 따라간다)을 읽는다.
--      상시 정책이 아니다 — 승인·반려로 상태가 바뀌면 다시 닫힌다. 개인 과목 자체(subjects)는 계속 관리자에게 0행이다(UG1).
-- 승인 반입(apply_import)·알림은 이 조각에 없다(조각 21·22).

create table authoring.publish_requests (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references catalog.question_sets(id) on delete cascade, -- 요청한 개인 세트
  owner_id uuid not null references access.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references access.profiles(id) on delete set null,
  reason text, -- 반려 사유(승인 때는 메모)
  published_set_id uuid references catalog.question_sets(id) on delete set null, -- 승인으로 생긴 공개본 세트
  constraint publish_requests_review_check check (
    (status = 'pending' and reviewed_at is null and reason is null and published_set_id is null)
    or (status = 'approved' and reviewed_at is not null)
    or (status = 'rejected' and reviewed_at is not null and published_set_id is null and coalesce(btrim(reason), '') <> '')
  )
);
comment on table authoring.publish_requests is '개인 세트의 공개 요청: 상태·요청/검토 시각·검토자·사유·승인 후 공개 세트 id. 세트당 대기 요청은 하나';
create unique index publish_requests_one_pending_key on authoring.publish_requests (set_id) where status = 'pending';
create index publish_requests_owner_idx on authoring.publish_requests (owner_id, requested_at desc);
create index publish_requests_status_idx on authoring.publish_requests (status, requested_at) where status = 'pending';
create index publish_requests_published_set_idx on authoring.publish_requests (published_set_id) where published_set_id is not null;

-- 요청 생성 검사용: 호출자가 소유한 개인 과목의 세트인가. definer 라 호출자 RLS 와 무관하게 판정한다
create function authoring.owns_personal_set(p_set uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from catalog.question_sets qs
    join catalog.subjects s on s.id = qs.subject_id
    where qs.id = p_set and s.visibility = 'personal' and s.owner_id = (select auth.uid())
  )
$$;

-- UG3: 대기 중 요청의 세트 id. 관리자에게만 값이 나온다(definer 라 publish_requests RLS 재귀 없음)
create function authoring.pending_publish_set_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select r.set_id from authoring.publish_requests r
  where r.status = 'pending' and (select access.is_admin())
$$;

revoke all on function authoring.owns_personal_set(uuid), authoring.pending_publish_set_ids() from public, anon;
grant execute on function authoring.owns_personal_set(uuid), authoring.pending_publish_set_ids() to authenticated, service_role;

alter table authoring.publish_requests enable row level security;

create policy "publish_requests: read own or admin" on authoring.publish_requests
  for select to authenticated
  using (owner_id = (select auth.uid()) or (select access.is_admin()));

create policy "publish_requests: insert own pending" on authoring.publish_requests
  for insert to authenticated
  with check (owner_id = (select auth.uid()) and status = 'pending' and authoring.owns_personal_set(set_id));

-- 검토: 관리자가 대기 요청을 승인/반려로 한 번 바꾼다. 검토자는 본인. 바뀐 뒤에는 using(status='pending') 이 막아 다시 못 고친다
create policy "publish_requests: admin review" on authoring.publish_requests
  for update to authenticated
  using ((select access.is_admin()) and status = 'pending')
  with check ((select access.is_admin()) and status in ('approved', 'rejected') and reviewed_by = (select auth.uid()));

-- 권한 단계 두 겹: 삭제 없음, 삽입은 set_id·owner_id 만, 갱신은 검토 열만
revoke all on authoring.publish_requests from anon, authenticated;
grant select on authoring.publish_requests to authenticated;
grant insert (set_id, owner_id) on authoring.publish_requests to authenticated;
grant update (status, reviewed_at, reviewed_by, reason, published_set_id) on authoring.publish_requests to authenticated;
grant all on authoring.publish_requests to service_role;

-- UG3 본문 읽기: 대기 중 세트만, 관리자만. 기존 "read" 정책과 OR 로 합쳐진다. 선지(choices)는 questions 를 따라가는 기존 정책이라 따로 열지 않는다
create policy "sets: admin read pending publish" on catalog.question_sets
  for select to authenticated
  using (id in (select authoring.pending_publish_set_ids()));
create policy "questions: admin read pending publish" on catalog.questions
  for select to authenticated
  using (set_id in (select authoring.pending_publish_set_ids()));
