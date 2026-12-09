-- 개인 과목(PersonalSubject): 사용자가 자기 문항을 모아 두는 과목. 소유자만 읽는다(관리자도 0행).
-- 만들기는 catalog.ensure_personal_subject 로만 한다. 기존 과목(public/restricted) 동작은 그대로.

-- 1. 스키마
alter table catalog.subjects drop constraint subjects_visibility_check;
alter table catalog.subjects add constraint subjects_visibility_check check (visibility in ('public', 'restricted', 'personal'));
alter table catalog.subjects add column owner_id uuid references access.profiles(id) on delete cascade;
alter table catalog.subjects add constraint subjects_personal_owner_check check ((visibility = 'personal') = (owner_id is not null));
create index subjects_owner_id_idx on catalog.subjects (owner_id);

-- 이름 unique: 개인 과목은 소유자 범위
alter table catalog.subjects drop constraint subjects_name_key;
create unique index subjects_name_global_key on catalog.subjects (name) where visibility <> 'personal';
create unique index subjects_owner_name_key on catalog.subjects (owner_id, name) where visibility = 'personal';

comment on column catalog.subjects.owner_id is '개인 과목(visibility=personal)의 소유자. 그 외 과목은 null';

-- 2. 읽기 함수: 관리자 가지에서 personal 제외, 소유자 가지 추가
create or replace function access.readable_subject_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from catalog.subjects s
  where ((select access.is_admin()) and s.visibility <> 'personal')
     or (s.visibility = 'public' and (select auth.uid()) is not null)
     or exists (select 1 from access.subject_members m where m.subject_id = s.id and m.user_id = (select auth.uid()))
     or (s.visibility = 'personal' and s.owner_id = (select auth.uid()))
$$;

-- 3. 정책: 관리자 쓰기 정책(for all, 읽기 포함)에서도 personal 제외. 사용자 직접 쓰기 정책은 원래 없다(함수로만).
alter policy "subjects: admin write" on catalog.subjects
  using ((select access.is_admin()) and visibility <> 'personal')
  with check ((select access.is_admin()) and visibility <> 'personal');

-- 4. 만들기 함수
create function catalog.ensure_personal_subject(p_base uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_base_name text;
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
  select s.name into v_base_name from catalog.subjects s where s.id = p_base;
  v_name := '내 문항 · ' || v_base_name;

  perform pg_advisory_xact_lock(hashtextextended('personal_subject:' || v_uid::text, 0));

  select s.id into v_id from catalog.subjects s
  where s.owner_id = v_uid and s.visibility = 'personal' and s.name = v_name;
  if v_id is not null then
    return v_id;
  end if;

  if (select count(*) from catalog.subjects s where s.owner_id = v_uid and s.visibility = 'personal') >= v_limit then
    raise exception 'personal_subject_limit' using errcode = 'P0001';
  end if;

  insert into catalog.subjects (name, visibility, owner_id, exam_only)
  values (v_name, 'personal', v_uid, false)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function catalog.ensure_personal_subject(uuid) from public, anon, service_role;
grant execute on function catalog.ensure_personal_subject(uuid) to authenticated;
