-- 의미 있는 주소 2/4: 링크를 만드는 읽기 모델에 키워드를 싣고, 게스트(비로그인)가 키워드 주소를 풀 수 있게 한다.
-- 되돌리기: supabase/rollback/20261230074221_catalog_address_resolve_down.sql
-- 1) mode_overview·guest_mode_overview 끝에 category_slug·subject_slug 열을 붙인다(반환 모양이 바뀌어 drop → create, 나머지는 20261224131707 과 같다).
--    옛 앱은 덧붙은 열을 무시하므로 배포 순서와 상관없다.
-- 2) anon 은 대분류 표와 옛 키워드 기록을 못 읽는다 → 공개 과목만 다루는 정의자 함수 두 개. 공개가 아니면 아무것도 돌려주지 않는다(있는지도 드러내지 않는다).
-- 3) 주소 칸이 모호하지 않게 (팀장 결정 12-30): 대분류 키워드 none·단원 키워드 print 예약(인쇄 화면 …/<과목>/print 와 요약 강 화면 …/<과목>/<단원> 이 겹친다),
--    uuid 모양 키워드 금지(주소 칸이 uuid 모양이면 언제나 id 로 읽는다). 운영에는 둘 다 해당 행이 없다(확인 12-30). 기본 키워드는 낱말 4개까지라 uuid 모양이 나오지 않는다.
--    TS 규칙은 src/contexts/catalog/domain/slug.ts(isSlug·RESERVED_UNIT_SLUGS)와 같다.
set local lock_timeout = '5s';

-- 대분류 none 은 옛 주소 ?cat=none("기타") 자리라 예약(etc 와 함께)
alter table catalog.categories drop constraint categories_slug_reserved_check;
alter table catalog.categories add constraint categories_slug_reserved_check check (slug not in ('etc', 'none'));
comment on column catalog.categories.slug is '주소 키워드(영어). 전체에서 고유, etc·none 은 예약, uuid 모양 금지. 바꾸면 옛 값은 catalog.slug_history 로';
alter table catalog.units drop constraint units_slug_reserved_check;
alter table catalog.units add constraint units_slug_reserved_check check (slug not in ('lesson', 'print'));
alter table catalog.categories add constraint categories_slug_not_uuid_check check (slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
alter table catalog.subjects add constraint subjects_slug_not_uuid_check check (slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
alter table catalog.units add constraint units_slug_not_uuid_check check (slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
-- 레슨(curriculum 자기 표의 제약)
alter table curriculum.lessons add constraint lessons_slug_not_uuid_check check (slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
comment on column catalog.units.slug is '주소 키워드(영어). 같은 과목·같은 부모 단원 안에서 고유, lesson·print 는 예약, uuid 모양 금지';

-- 빈 키워드 찾기: 대분류는 none, 단원은 print 도 쓰인 것으로 본다(20261229100009 과 같고 예약어만 늘었다)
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
    when 'category' then cand in ('etc', 'none') or exists (select 1 from catalog.categories c where c.slug = cand and c.id <> p_id)
    when 'subject' then exists (select 1 from catalog.subjects s where s.slug = cand and s.id <> p_id and s.owner_id is not distinct from owner)
    else cand in ('lesson', 'print') or exists (select 1 from catalog.units u where u.slug = cand and u.id <> p_id
      and u.subject_id = subj and coalesce(u.parent_id, zero) = parent)
  end) loop
    i := i + 1;
    cand := rtrim(left(p_base, 60 - char_length(i::text) - 1), '-') || '-' || i;
  end loop;
  return cand;
end $$;

drop function catalog.mode_overview();
create function catalog.mode_overview()
 returns table(mode text, category_id uuid, category_name text, category_sort integer, subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count integer, category_slug text, subject_slug text)
 language sql stable set search_path to ''
as $function$
  with qn as (select q.subject_id, count(*)::int as n from catalog.questions q where q.kind = 'normal' group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs group by qs.subject_id),
       ln as (select l.subject_id, count(*)::int as n from curriculum.lessons l where l.status = 'published' group by l.subject_id),
       yn as (select y.subject_id, count(*)::int as n from curriculum.summaries y where y.status = 'published' group by y.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n, c.slug, s.slug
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
revoke all on function catalog.mode_overview() from public, anon;
grant execute on function catalog.mode_overview() to authenticated, service_role;

drop function catalog.guest_mode_overview();
create function catalog.guest_mode_overview()
 returns table(mode text, category_id uuid, category_name text, category_sort integer, subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count integer, category_slug text, subject_slug text)
 language sql stable security definer set search_path to ''
as $function$
  with pub as (select s.* from catalog.subjects s where s.visibility = 'public'),
       qn as (select q.subject_id, count(*)::int as n from catalog.questions q where q.kind = 'normal' and q.subject_id in (select id from pub) group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs where qs.subject_id in (select id from pub) group by qs.subject_id),
       ln as (select l.subject_id, count(*)::int as n from curriculum.lessons l
              where l.status = 'published' and l.subject_id in (select id from pub) group by l.subject_id),
       yn as (select y.subject_id, count(*)::int as n from curriculum.summaries y
              where y.status = 'published' and y.subject_id in (select id from pub) group by y.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n, c.slug, s.slug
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
revoke all on function catalog.guest_mode_overview() from public;
grant execute on function catalog.guest_mode_overview() to anon, authenticated, service_role;
comment on function catalog.guest_mode_overview() is
  '게스트 모드 첫 화면 읽기 모델. anon 실행은 의도(SECURITY DEFINER): 공개(public) 과목의 대분류·과목 이름·주소 키워드와 모드별 개수만 돌려준다. '
  'curriculum 표는 anon 권한이 없어 정의자로 읽는다. 로그인 사용자는 catalog.mode_overview 를 쓴다.';

-- 공개 과목 주소 한 칸 → 과목 id·키워드와 대분류 id·키워드. uuid 모양 칸은 과목 id(키워드는 uuid 모양일 수 없다), 아니면 지금 키워드, 없으면 옛 키워드(가장 최근 기록).
-- 공개 과목이 아니면 0행. 대분류 키워드는 대분류가 없으면 null(주소는 etc)
create function catalog.guest_subject_address(p_segment text)
returns table(subject_id uuid, subject_slug text, category_id uuid, category_slug text, exam_only boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.slug, s.category_id, c.slug, s.exam_only
  from catalog.subjects s
  left join catalog.categories c on c.id = s.category_id
  where s.visibility = 'public'
    and s.id = case when p_segment ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_segment::uuid
      else coalesce(
        (select x.id from catalog.subjects x where x.slug = p_segment and x.owner_id is null),
        (select h.entity_id from catalog.slug_history h where h.kind = 'subject' and h.old_slug = p_segment and h.scope_id is null order by h.seq desc limit 1))
      end
$$;
revoke all on function catalog.guest_subject_address(text) from public;
grant execute on function catalog.guest_subject_address(text) to anon, authenticated, service_role;
comment on function catalog.guest_subject_address(text) is
  '게스트 주소 해석. anon 실행은 의도(SECURITY DEFINER): 공개(public) 과목의 id·키워드와 그 대분류 키워드만 돌려준다. 공개가 아니면 0행';

-- catalog.resolve_old_slug 의 게스트판: 찾은 항목이 공개 과목(대분류는 공개 과목이 든 것, 단원은 공개 과목의 것)일 때만 id, 아니면 null
create function catalog.guest_resolve_old_slug(p_kind text, p_slug text, p_scope uuid default null)
returns uuid language sql stable security definer set search_path = '' as $$
  select h.entity_id from catalog.slug_history h
  where h.kind = p_kind and h.old_slug = p_slug
    and (h.scope_id = p_scope or (p_scope is null and h.scope_id is null))
    and case h.kind
      when 'category' then exists (select 1 from catalog.subjects s where s.category_id = h.entity_id and s.visibility = 'public')
      when 'subject' then exists (select 1 from catalog.subjects s where s.id = h.entity_id and s.visibility = 'public')
      else exists (select 1 from catalog.units u join catalog.subjects s on s.id = u.subject_id where u.id = h.entity_id and s.visibility = 'public')
    end
  order by h.seq desc
  limit 1
$$;
revoke all on function catalog.guest_resolve_old_slug(text, text, uuid) from public;
grant execute on function catalog.guest_resolve_old_slug(text, text, uuid) to anon, authenticated, service_role;
comment on function catalog.guest_resolve_old_slug(text, text, uuid) is
  '게스트 옛 주소 키워드 찾기. anon 실행은 의도(SECURITY DEFINER): 공개(public) 과목에 딸린 항목의 id 만 돌려준다. 아니면 null';
