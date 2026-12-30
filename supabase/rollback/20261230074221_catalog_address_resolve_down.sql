-- 되돌리기(수동 실행): 주소 해석 (20261230074221_catalog_address_resolve).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261230074221_catalog_address_resolve_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261230074221
-- 순서: 키워드 주소 라우트(주소 2/4)를 읽는 앱을 먼저 되돌린다 — 그 앱은 읽기 모델의 키워드 열과 게스트 해석 함수를 쓴다.
-- 읽기 모델은 20261224131707 의 모양(키워드 열 없음)으로, 단원 예약어·free_slug 는 20261229100009 로 돌린다. uuid 모양 금지 검사를 뺀다. 잃는 데이터는 없다.
begin;
set local lock_timeout = '5s';
drop function if exists catalog.guest_resolve_old_slug(text, text, uuid);
drop function if exists catalog.guest_subject_address(text);
alter table catalog.categories drop constraint if exists categories_slug_reserved_check;
alter table catalog.categories add constraint categories_slug_reserved_check check (slug <> 'etc');
comment on column catalog.categories.slug is '주소 키워드(영어). 전체에서 고유, etc 는 예약. 바꾸면 옛 값은 catalog.slug_history 로';
alter table catalog.units drop constraint if exists units_slug_reserved_check;
alter table catalog.units add constraint units_slug_reserved_check check (slug <> 'lesson');
alter table catalog.categories drop constraint if exists categories_slug_not_uuid_check;
alter table catalog.subjects drop constraint if exists subjects_slug_not_uuid_check;
alter table catalog.units drop constraint if exists units_slug_not_uuid_check;
alter table curriculum.lessons drop constraint if exists lessons_slug_not_uuid_check;
comment on column catalog.units.slug is '주소 키워드(영어). 같은 과목·같은 부모 단원 안에서 고유, lesson 은 예약';
create or replace function catalog.free_slug(p_kind text, p_id uuid, p_row jsonb, p_base text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  zero constant uuid := '00000000-0000-0000-0000-000000000000';
  owner uuid := (p_row->>'owner_id')::uuid;
  subj uuid := (p_row->>'subject_id')::uuid;
  parent uuid := coalesce((p_row->>'parent_id')::uuid, zero);
  cand text := p_base;
  i int := 1;
begin
  perform catalog.lock_slug_scope(p_kind, p_row);
  while (case p_kind
    when 'category' then cand = 'etc' or exists (select 1 from catalog.categories c where c.slug = cand and c.id <> p_id)
    when 'subject' then exists (select 1 from catalog.subjects s where s.slug = cand and s.id <> p_id and s.owner_id is not distinct from owner)
    else cand = 'lesson' or exists (select 1 from catalog.units u where u.slug = cand and u.id <> p_id
      and u.subject_id = subj and coalesce(u.parent_id, zero) = parent)
  end) loop
    i := i + 1;
    cand := rtrim(left(p_base, 60 - char_length(i::text) - 1), '-') || '-' || i;
  end loop;
  return cand;
end $$;
drop function if exists catalog.mode_overview();
drop function if exists catalog.guest_mode_overview();
CREATE FUNCTION catalog.mode_overview()
 RETURNS TABLE(mode text, category_id uuid, category_name text, category_sort integer, subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with qn as (select q.subject_id, count(*)::int as n from catalog.questions q where q.kind = 'normal' group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs group by qs.subject_id),
       ln as (select l.subject_id, count(*)::int as n from curriculum.lessons l where l.status = 'published' group by l.subject_id),
       yn as (select y.subject_id, count(*)::int as n from curriculum.summaries y where y.status = 'published' group by y.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n
  from catalog.subjects s
  left join catalog.subjects b on b.id = s.base_subject_id
  left join catalog.categories c on c.id = coalesce(s.category_id, b.category_id)
  left join qn on qn.subject_id = s.id
  left join sn on sn.subject_id = s.id
  left join ln on ln.subject_id = s.id
  left join yn on yn.subject_id = s.id
  cross join lateral (values
    ('practice', coalesce(qn.n, 0), not s.exam_only),
    ('exam', coalesce(sn.n, 0), s.exam_only and coalesce(sn.n, 0) > 0),
    ('roadmap', coalesce(ln.n, 0), coalesce(ln.n, 0) > 0),
    ('summary', coalesce(yn.n, 0), coalesce(yn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$function$;

CREATE FUNCTION catalog.guest_mode_overview()
 RETURNS TABLE(mode text, category_id uuid, category_name text, category_sort integer, subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with pub as (select s.* from catalog.subjects s where s.visibility = 'public'),
       qn as (select q.subject_id, count(*)::int as n from catalog.questions q where q.kind = 'normal' and q.subject_id in (select id from pub) group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs where qs.subject_id in (select id from pub) group by qs.subject_id),
       ln as (select l.subject_id, count(*)::int as n from curriculum.lessons l
              where l.status = 'published' and l.subject_id in (select id from pub) group by l.subject_id),
       yn as (select y.subject_id, count(*)::int as n from curriculum.summaries y
              where y.status = 'published' and y.subject_id in (select id from pub) group by y.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n
  from pub s
  left join catalog.categories c on c.id = s.category_id
  left join qn on qn.subject_id = s.id
  left join sn on sn.subject_id = s.id
  left join ln on ln.subject_id = s.id
  left join yn on yn.subject_id = s.id
  cross join lateral (values
    ('practice', coalesce(qn.n, 0), not s.exam_only),
    ('exam', coalesce(sn.n, 0), s.exam_only and coalesce(sn.n, 0) > 0),
    ('roadmap', coalesce(ln.n, 0), coalesce(ln.n, 0) > 0),
    ('summary', coalesce(yn.n, 0), coalesce(yn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$function$;

revoke all on function catalog.mode_overview() from public, anon;
grant execute on function catalog.mode_overview() to authenticated, service_role;
revoke all on function catalog.guest_mode_overview() from public;
grant execute on function catalog.guest_mode_overview() to anon, authenticated, service_role;
comment on function catalog.guest_mode_overview() is
  '게스트 모드 첫 화면 읽기 모델. anon 실행은 의도(SECURITY DEFINER): 공개(public) 과목의 대분류·과목 이름과 모드별 개수만 돌려준다. '
  'curriculum 표는 anon 권한이 없어 정의자로 읽는다. 로그인 사용자는 catalog.mode_overview 를 쓴다.';
commit;
