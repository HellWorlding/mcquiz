-- 사용자 생성 20/40: authoring.publish_requests — 개인 세트를 공개 과목에 올려 달라는 요청(공개 = 관리자 승인, 갈림길 C-b).
-- 소유자: 자기 요청 읽기·생성(대기 상태로만). 관리자: 전체 읽기·검토(대기 → 승인/반려 한 번). 그 외는 0행.
-- UG3: 대기 중 요청의 세트 본문은 RLS 를 넓히지 않고 함수 authoring.pending_request_preview 로만 관리자에게 준다
--      (과목 필터 없는 관리자 조회에 개인 문항이 섞이지 않게). 승인·반려·철회로 대기가 끝나면 함수도 0행이다. 개인 과목·문항 RLS 는 그대로(UG1).
-- 소유자는 대기 요청을 철회할 수 있고(withdraw_publish_request), 소유자당 동시 대기는 5건까지.
-- 승인 반입(apply_import)·알림은 이 조각에 없다(조각 21·22).

create table authoring.publish_requests (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references catalog.question_sets(id) on delete cascade, -- 요청한 개인 세트
  owner_id uuid not null references access.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references access.profiles(id) on delete set null,
  reason text, -- 반려 사유(승인 때는 메모)
  published_set_id uuid references catalog.question_sets(id) on delete set null, -- 승인으로 생긴 공개본 세트
  constraint publish_requests_review_check check (
    (status = 'pending' and reviewed_at is null and reason is null and published_set_id is null)
    or (status = 'approved' and reviewed_at is not null)
    or (status = 'rejected' and reviewed_at is not null and published_set_id is null and coalesce(btrim(reason), '') <> '')
    or (status = 'withdrawn' and reviewed_at is null and reason is null and published_set_id is null)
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

-- UG3: 관리자 미리보기. 호출자가 관리자이고 요청이 대기일 때만 그 세트의 문항·선지·해설을 돌려준다(아니면 0행). 읽기 전용
create function authoring.pending_request_preview(p_request_id uuid)
returns table (question_id uuid, ord int, prompt text, format text, correct_choice int, explanation text, choices jsonb)
language sql stable security definer set search_path = '' as $$
  select q.id, q.ord, q.prompt, q.format, q.correct_choice, q.explanation,
         coalesce((select jsonb_agg(jsonb_build_object('ord', c.ord, 'text', c.text, 'explanation', c.explanation) order by c.ord)
                   from catalog.choices c where c.question_id = q.id), '[]'::jsonb)
  from authoring.publish_requests r
  join catalog.questions q on q.set_id = r.set_id
  where r.id = p_request_id and r.status = 'pending' and (select access.is_admin())
  order by q.ord
$$;

-- 소유자 철회: 본인 대기 요청의 status 만 'withdrawn' 으로. 다른 열은 건드리지 않는다. 바꾼 행이 있으면 true
create function authoring.withdraw_publish_request(p_request_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update authoring.publish_requests set status = 'withdrawn'
  where id = p_request_id and owner_id = (select auth.uid()) and status = 'pending';
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

-- 소유자당 동시 대기 5건 상한(사용자별 advisory lock 으로 동시 삽입도 막는다)
create function authoring.publish_requests_pending_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' then
    perform pg_advisory_xact_lock(hashtextextended('publish_requests:' || new.owner_id::text, 0));
    if (select count(*) from authoring.publish_requests p where p.owner_id = new.owner_id and p.status = 'pending') >= 5 then
      raise exception 'pending_limit' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger publish_requests_pending_limit before insert on authoring.publish_requests
  for each row execute function authoring.publish_requests_pending_limit();

revoke all on function authoring.owns_personal_set(uuid), authoring.pending_request_preview(uuid), authoring.withdraw_publish_request(uuid), authoring.publish_requests_pending_limit() from public, anon, authenticated;
grant execute on function authoring.owns_personal_set(uuid), authoring.pending_request_preview(uuid), authoring.withdraw_publish_request(uuid) to authenticated;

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
