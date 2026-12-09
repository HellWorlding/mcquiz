-- 개인 과목(PersonalSubject): 사용자가 자기 문항을 모아 두는 과목. 소유자만 읽는다(관리자도 0행).
-- 만들기는 catalog.ensure_personal_subject 로만 한다. 기존 과목(public/restricted) 동작은 그대로.

-- 1. 스키마
alter table catalog.subjects drop constraint subjects_visibility_check;
alter table catalog.subjects add constraint subjects_visibility_check check (visibility in ('public', 'restricted', 'personal'));
alter table catalog.subjects add column owner_id uuid references access.profiles(id) on delete cascade;
alter table catalog.subjects add constraint subjects_personal_owner_check check ((visibility = 'personal') = (owner_id is not null));
create index subjects_owner_id_idx on catalog.subjects (owner_id);

-- 원 과목: 개인 과목이 어느 과목에서 파생됐는지 id 로 추적한다(이름은 표시용)
alter table catalog.subjects add column base_subject_id uuid references catalog.subjects(id) on delete set null;
alter table catalog.subjects add constraint subjects_base_personal_check check (visibility = 'personal' or base_subject_id is null);
create unique index subjects_owner_base_key on catalog.subjects (owner_id, base_subject_id) where visibility = 'personal';

-- 이름 unique: 전역은 personal 제외(개인 과목 이름은 표시용이라 unique 없음)
alter table catalog.subjects drop constraint subjects_name_key;
create unique index subjects_name_global_key on catalog.subjects (name) where visibility <> 'personal';

comment on column catalog.subjects.base_subject_id is '개인 과목의 원 과목(id 추적). 원 과목이 지워지면 null';
comment on column catalog.subjects.owner_id is '개인 과목(visibility=personal)의 소유자. 그 외 과목은 null';

-- 2. 읽기 함수: 관리자 가지에서 personal 제외, 소유자 가지 추가
create or replace function access.readable_subject_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from catalog.subjects s
  where ((select access.is_admin()) and s.visibility <> 'personal')
     or (s.visibility = 'public' and (select auth.uid()) is not null)
     or (s.visibility <> 'personal' and exists (select 1 from access.subject_members m where m.subject_id = s.id and m.user_id = (select auth.uid())))
     or (s.visibility = 'personal' and s.owner_id = (select auth.uid()))
$$;

-- 3. 정책: 관리자 쓰기 정책(for all, 읽기 포함)에서도 personal 제외. 사용자 직접 쓰기 정책은 원래 없다(함수로만).
alter policy "subjects: admin write" on catalog.subjects
  using ((select access.is_admin()) and visibility <> 'personal')
  with check ((select access.is_admin()) and visibility <> 'personal');

-- 3b. 멤버십 우회 차단: 관리자가 personal 과목에 멤버 행을 넣지 못하게 한다.
-- 정책 안에서 catalog.subjects 를 직접 읽으면 관리자에게는 personal 행이 안 보여 검사가 뚫리므로 definer 함수로 본다.
create function catalog.is_personal_subject(p_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from catalog.subjects s where s.id = p_id and s.visibility = 'personal')
$$;
revoke all on function catalog.is_personal_subject(uuid) from public, anon;
grant execute on function catalog.is_personal_subject(uuid) to authenticated;

alter policy "members: admin write" on access.subject_members
  using ((select access.is_admin()) and not catalog.is_personal_subject(subject_id))
  with check ((select access.is_admin()) and not catalog.is_personal_subject(subject_id));

-- 4. 만들기 함수
create function catalog.ensure_personal_subject(p_base uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_base_name text;
  v_base_vis text;
  v_name text;
  v_id uuid;
  v_limit constant int := 20;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_base is null or not exists (select 1 from access.readable_subject_ids() r where r = p_base) then
    raise exception 'subject_not_readable' using errcode = '42501';
  end if;
  select s.name, s.visibility into v_base_name, v_base_vis from catalog.subjects s where s.id = p_base;
  if v_base_vis = 'personal' then
    raise exception 'base_is_personal' using errcode = 'P0001';
  end if;
  v_name := '내 문항 · ' || v_base_name;

  perform pg_advisory_xact_lock(hashtextextended('personal_subject:' || v_uid::text, 0));

  select s.id into v_id from catalog.subjects s
  where s.owner_id = v_uid and s.visibility = 'personal' and s.base_subject_id = p_base;
  if v_id is not null then
    return v_id;
  end if;

  if (select count(*) from catalog.subjects s where s.owner_id = v_uid and s.visibility = 'personal') >= v_limit then
    raise exception 'personal_subject_limit' using errcode = 'P0001';
  end if;

  insert into catalog.subjects (name, visibility, owner_id, base_subject_id, exam_only)
  values (v_name, 'personal', v_uid, p_base, false)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function catalog.ensure_personal_subject(uuid) from public, anon, service_role;
grant execute on function catalog.ensure_personal_subject(uuid) to authenticated;
