-- 개인 과목 되돌리기.
-- 실행: psql 로 이 파일을 실행한 뒤, 원격이면 `supabase migration repair --status reverted 20261209051655`.
-- 순서: 이 조각 위에 쌓인 개인 과목 후속 롤백(문항 쓰기·authoring 표 등)을 먼저 실행한 뒤 이 파일.
-- personal 행이 남아 있으면 제약 복원에서 실패한다(의도). 먼저 직접 지우고 실행할 것:
--   delete from catalog.subjects where visibility = 'personal';

drop function if exists catalog.ensure_personal_subject(uuid);

alter policy "members: admin write" on access.subject_members
  using ((select access.is_admin())) with check ((select access.is_admin()));
drop function if exists catalog.is_personal_subject(uuid);

create or replace function access.readable_subject_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from catalog.subjects s
  where (select access.is_admin())
     or (s.visibility = 'public' and (select auth.uid()) is not null)
     or exists (select 1 from access.subject_members m where m.subject_id = s.id and m.user_id = (select auth.uid()))
$$;

alter policy "subjects: admin write" on catalog.subjects
  using ((select access.is_admin())) with check ((select access.is_admin()));

drop index if exists catalog.subjects_owner_base_key;
alter table catalog.subjects drop constraint subjects_base_personal_check;
alter table catalog.subjects drop column base_subject_id;
drop index if exists catalog.subjects_name_global_key;
alter table catalog.subjects add constraint subjects_name_key unique (name);
alter table catalog.subjects drop constraint subjects_personal_owner_check;
drop index if exists catalog.subjects_owner_id_idx;
alter table catalog.subjects drop column owner_id;
alter table catalog.subjects drop constraint subjects_visibility_check;
alter table catalog.subjects add constraint subjects_visibility_check check (visibility in ('public', 'restricted'));
