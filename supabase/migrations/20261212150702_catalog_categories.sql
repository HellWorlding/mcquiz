-- 대분류(Category): 과목을 묶는 갈래 (D-049, 이슈 #110). 과목에는 대분류와 짧은 이름(short_name)을 단다.
-- 대분류에는 권한 칸이 없다. 그 안에 읽을 수 있는 과목이 하나라도 있으면 보이고, 없으면 이름조차 보이지 않는다.
-- 대분류 배정은 시드에 넣지 않는다(관리자 화면·CLI 로 한다).

-- 1. 표
create table catalog.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  constraint categories_name_key unique (name),
  constraint categories_name_check check (name = btrim(name) and char_length(name) between 1 and 40)
);
comment on table catalog.categories is '대분류: 과목을 묶는 갈래. 읽을 수 있는 과목이 든 대분류만 보인다';

alter table catalog.subjects add column category_id uuid references catalog.categories(id) on delete set null;
alter table catalog.subjects add column short_name text;
alter table catalog.subjects add constraint subjects_short_name_check
  check (short_name is null or (short_name = btrim(short_name) and char_length(short_name) between 1 and 40));
-- 개인 과목은 대분류를 직접 갖지 않는다. 원 과목(base_subject_id)의 대분류 아래에 보인다
alter table catalog.subjects add constraint subjects_personal_category_check
  check (visibility <> 'personal' or category_id is null);
create index subjects_category_id_idx on catalog.subjects (category_id) where category_id is not null;
comment on column catalog.subjects.category_id is '대분류. null 이면 화면에서 "기타"';
comment on column catalog.subjects.short_name is '화면에 쓰는 짧은 이름. null 이면 name 을 쓴다';

-- 2. 권한: anon 은 표를 직접 읽지 못한다(게스트는 아래 guest_mode_overview 로만)
alter table catalog.categories enable row level security;
revoke all on catalog.categories from anon, public;
grant all on catalog.categories to authenticated, service_role;

-- 읽기: 읽을 수 있는 과목이 든 대분류, 또는 관리자. 하위 질의는 행과 무관해 쿼리당 1회만 평가된다
create policy "categories: read if has readable subject" on catalog.categories for select to authenticated
  using (
    (select access.is_admin())
    or id in (
      select s.category_id from catalog.subjects s
      where s.category_id is not null and s.id in (select access.readable_subject_ids())
    )
  );
create policy "categories: admin write" on catalog.categories for all to authenticated
  using ((select access.is_admin())) with check ((select access.is_admin()));

-- 3. 읽기 모델: 홈·모드 목록을 한 번에 그린다. 행 하나 = (모드, 그 모드에서 보이는 과목).
-- security invoker 라 과목·문항·세트·대분류 모두 호출자의 RLS 로 걸러진다.
-- practice: 모의고사 전용이 아닌 과목(내용 수 = 문항 수). exam: 세트가 있는 과목(내용 수 = 세트 수).
-- roadmap·summary 는 아직 내용이 없어 행이 나오지 않는다(내용 수 0).
-- 개인 과목은 원 과목의 대분류를 따른다. 원 과목이 없거나 읽을 수 없으면 대분류 없음("기타").
create function catalog.mode_overview()
returns table (
  mode text, category_id uuid, category_name text, category_sort int,
  subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count int
)
language sql stable security invoker set search_path = '' as $$
  with qn as (select q.subject_id, count(*)::int as n from catalog.questions q group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs group by qs.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n
  from catalog.subjects s
  left join catalog.subjects b on b.id = s.base_subject_id
  left join catalog.categories c on c.id = coalesce(s.category_id, b.category_id)
  left join qn on qn.subject_id = s.id
  left join sn on sn.subject_id = s.id
  cross join lateral (values
    ('practice', coalesce(qn.n, 0), not s.exam_only),
    ('exam', coalesce(sn.n, 0), coalesce(sn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$$;
revoke all on function catalog.mode_overview() from public, anon;
grant execute on function catalog.mode_overview() to authenticated, service_role;

-- 게스트(비로그인)용: 공개 과목과 공개 과목이 든 대분류만. 거르는 일은 이 SQL 안에서 끝낸다(코드에서 거르지 않는다).
-- anon 은 categories 를 직접 읽을 수 없으므로 definer 로 두고, 조건을 visibility = 'public' 으로 고정한다. 인자가 없다.
create function catalog.guest_mode_overview()
returns table (
  mode text, category_id uuid, category_name text, category_sort int,
  subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count int
)
language sql stable security definer set search_path = '' as $$
  with pub as (select s.* from catalog.subjects s where s.visibility = 'public'),
       qn as (select q.subject_id, count(*)::int as n from catalog.questions q where q.subject_id in (select id from pub) group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs where qs.subject_id in (select id from pub) group by qs.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n
  from pub s
  left join catalog.categories c on c.id = s.category_id
  left join qn on qn.subject_id = s.id
  left join sn on sn.subject_id = s.id
  cross join lateral (values
    ('practice', coalesce(qn.n, 0), not s.exam_only),
    ('exam', coalesce(sn.n, 0), coalesce(sn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$$;
revoke all on function catalog.guest_mode_overview() from public;
grant execute on function catalog.guest_mode_overview() to anon, authenticated, service_role;
