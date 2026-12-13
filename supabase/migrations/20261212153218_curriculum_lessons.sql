-- 학습 모드 7/19 (D-049): curriculum 스키마와 표 3개 — 트랙(tracks)·레슨(lessons)·키워드 요약(summaries).
-- 읽기: 과목 읽기 권한 + 게시(published)만. 관리자(관리 가능한 과목)와 개인 과목 주인은 초안(draft)도 읽는다.
-- 쓰기: 관리자(관리 가능한 과목)와 개인 과목 주인(자기 과목만). anon 에는 아무 권한도 주지 않는다(게스트는 catalog.guest_mode_overview 로만).
-- 트랙이 없는 과목은 기본 트랙 하나로 본다: track_id null = 기본 트랙.
-- catalog.mode_overview / guest_mode_overview 에 roadmap·summary 행을 더한다(반환 열 모양은 그대로).
-- supabase/config.toml [api] schemas 에 curriculum 을 더했다. 원격 PostgREST 노출 목록은 캡틴 몫.

create schema if not exists curriculum;
grant usage on schema curriculum to authenticated, service_role;
alter default privileges in schema curriculum grant all on tables to authenticated, service_role;
alter default privileges in schema curriculum grant all on sequences to authenticated, service_role;
alter default privileges in schema curriculum revoke execute on functions from public;
alter default privileges in schema curriculum grant all on functions to service_role;

-- 1. 쓰기 가능한 과목 집합: 관리자가 관리하는 과목(개인 과목 제외) + 호출자가 주인인 개인 과목.
-- definer 라 호출자 RLS 와 무관하게 판정한다. 정책에서는 in (select …) 로 써서 쿼리당 1회 평가된다
create function curriculum.editable_subject_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from catalog.subjects s
  where ((select access.is_admin()) and s.visibility <> 'personal')
     or (s.visibility = 'personal' and s.owner_id = (select auth.uid()))
$$;
revoke all on function curriculum.editable_subject_ids() from public, anon;
grant execute on function curriculum.editable_subject_ids() to authenticated, service_role;

-- 2. 표
create table curriculum.tracks (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references catalog.subjects(id) on delete cascade,
  name text not null,
  level int not null default 1 check (level between 1 and 99),
  sort int not null default 0,
  created_at timestamptz not null default now(),
  constraint tracks_name_check check (name = btrim(name) and char_length(name) between 1 and 40),
  constraint tracks_subject_name_key unique (subject_id, name),
  constraint tracks_id_subject_key unique (id, subject_id) -- 레슨·요약이 같은 과목의 트랙만 가리키게(복합 FK)
);
comment on table curriculum.tracks is '트랙: 같은 과목 안의 난이도 단계(초급·중급…). 트랙이 없는 과목은 기본 트랙(track_id null) 하나로 본다';

create table curriculum.lessons (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references catalog.subjects(id) on delete cascade,
  unit_id uuid not null references catalog.units(id) on delete cascade,
  track_id uuid,
  title text not null,
  body_md text not null default '',
  status text not null default 'draft' check (status in ('draft', 'published')),
  version int not null default 1 check (version >= 1),
  created_by uuid default auth.uid() references access.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lessons_title_check check (title = btrim(title) and char_length(title) between 1 and 200),
  constraint lessons_body_size_check check (octet_length(body_md) <= 204800), -- 한 편 200KB (이슈 9절 5)
  constraint lessons_track_fk foreign key (track_id, subject_id) references curriculum.tracks(id, subject_id), -- 레슨이 있는 트랙은 지울 수 없다
  constraint lessons_unit_track_key unique nulls not distinct (unit_id, track_id) -- 단원×트랙(기본 트랙 포함)마다 한 편
);
comment on table curriculum.lessons is '레슨: 단원 하나(트랙이 있으면 단원×트랙)당 한 편인 줄글 교재. 게시(published)된 것만 학습자에게 보인다';
create index lessons_subject_idx on curriculum.lessons (subject_id, track_id);

create table curriculum.summaries (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references catalog.subjects(id) on delete cascade,
  unit_id uuid references catalog.units(id) on delete cascade, -- null 이면 과목 전체 결론
  track_id uuid,
  body jsonb not null default '{}' check (jsonb_typeof(body) = 'object'),
  constraint summaries_body_size_check check (octet_length(body::text) <= 204800), -- 레슨 본문과 같은 200KB
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint summaries_track_fk foreign key (track_id, subject_id) references curriculum.tracks(id, subject_id),
  constraint summaries_subject_unit_track_key unique nulls not distinct (subject_id, unit_id, track_id)
);
comment on table curriculum.summaries is '키워드 요약: 단원별 키워드·설명, unit_id null 은 과목 전체 결론. 게시(published)된 것만 학습자에게 보인다';

-- 3. 단원이 같은 과목의 것인지 확인하고, 고칠 때 updated_at 을 새로 찍는다.
-- invoker 라 호출자가 읽을 수 있는 단원만 보인다(쓰는 사람은 그 과목을 읽을 수 있으므로 충분하다)
create function curriculum.guard_content_row()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.unit_id is not null
     and not exists (select 1 from catalog.units u where u.id = new.unit_id and u.subject_id = new.subject_id) then
    raise exception 'unit_not_in_subject' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end $$;
revoke all on function curriculum.guard_content_row() from public, anon, authenticated;
create trigger lessons_guard before insert or update on curriculum.lessons
  for each row execute function curriculum.guard_content_row();
create trigger summaries_guard before insert or update on curriculum.summaries
  for each row execute function curriculum.guard_content_row();

-- 작성자: 로그인 사용자가 넣으면 본인 id 로 고정한다(위조 방지). auth.uid() 가 null(service_role·스크립트)이면 준 값을 둔다. 고칠 때는 바꿀 수 없다
create function curriculum.guard_lesson_author()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce((select auth.uid()), new.created_by);
  else
    new.created_by := old.created_by;
  end if;
  return new;
end $$;
revoke all on function curriculum.guard_lesson_author() from public, anon, authenticated;
create trigger lessons_author before insert or update on curriculum.lessons
  for each row execute function curriculum.guard_lesson_author();

-- 과목당 트랙 20개까지(모든 과목). 레슨·요약은 단원×트랙 고유 제약으로 묶이므로 트랙 수가 곧 상한이 된다.
-- 과목별 잠금으로 동시 삽입을 한 줄로 세운다. definer 라 호출자 RLS 와 무관하게 센다(쓰기 권한은 RLS 가 따로 본다)
create function curriculum.enforce_track_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('curriculum_tracks:' || new.subject_id::text, 0));
  if (select count(*) from curriculum.tracks t where t.subject_id = new.subject_id and t.id <> new.id) >= 20 then
    raise exception 'track_limit' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function curriculum.enforce_track_limit() from public, anon, authenticated;
create trigger tracks_limit before insert or update of subject_id on curriculum.tracks
  for each row execute function curriculum.enforce_track_limit();

-- 4. 권한
alter table curriculum.tracks enable row level security;
alter table curriculum.lessons enable row level security;
alter table curriculum.summaries enable row level security;
revoke all on curriculum.tracks, curriculum.lessons, curriculum.summaries from anon, public;
grant all on curriculum.tracks, curriculum.lessons, curriculum.summaries to authenticated, service_role;

create policy "tracks: read if subject readable" on curriculum.tracks for select to authenticated
  using (subject_id in (select access.readable_subject_ids()));
create policy "tracks: editor write" on curriculum.tracks for all to authenticated
  using (subject_id in (select curriculum.editable_subject_ids()))
  with check (subject_id in (select curriculum.editable_subject_ids()));

create policy "lessons: read published or editor" on curriculum.lessons for select to authenticated
  using (
    subject_id in (select access.readable_subject_ids())
    and (status = 'published' or subject_id in (select curriculum.editable_subject_ids()))
  );
create policy "lessons: editor write" on curriculum.lessons for all to authenticated
  using (subject_id in (select curriculum.editable_subject_ids()))
  with check (subject_id in (select curriculum.editable_subject_ids()));

create policy "summaries: read published or editor" on curriculum.summaries for select to authenticated
  using (
    subject_id in (select access.readable_subject_ids())
    and (status = 'published' or subject_id in (select curriculum.editable_subject_ids()))
  );
create policy "summaries: editor write" on curriculum.summaries for all to authenticated
  using (subject_id in (select curriculum.editable_subject_ids()))
  with check (subject_id in (select curriculum.editable_subject_ids()));

-- 5. 읽기 모델: 20261212150702 의 정의 + roadmap(게시 레슨 수)·summary(게시 요약 수) 행.
-- 호출자 권한(invoker)이라 레슨·요약도 RLS 로 걸러지고, 관리자의 초안이 세어지지 않게 status 를 SQL 에서 고정한다.
create or replace function catalog.mode_overview()
returns table (
  mode text, category_id uuid, category_name text, category_sort int,
  subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count int
)
language sql stable security invoker set search_path = '' as $$
  with qn as (select q.subject_id, count(*)::int as n from catalog.questions q group by q.subject_id),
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
    ('exam', coalesce(sn.n, 0), coalesce(sn.n, 0) > 0),
    ('roadmap', coalesce(ln.n, 0), coalesce(ln.n, 0) > 0),
    ('summary', coalesce(yn.n, 0), coalesce(yn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$$;

-- 게스트용: 공개 과목의 게시된 레슨·요약만 센다. 거르는 일은 이 SQL 안에서 끝낸다(definer, 인자 없음)
create or replace function catalog.guest_mode_overview()
returns table (
  mode text, category_id uuid, category_name text, category_sort int,
  subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count int
)
language sql stable security definer set search_path = '' as $$
  with pub as (select s.* from catalog.subjects s where s.visibility = 'public'),
       qn as (select q.subject_id, count(*)::int as n from catalog.questions q where q.subject_id in (select id from pub) group by q.subject_id),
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
    ('exam', coalesce(sn.n, 0), coalesce(sn.n, 0) > 0),
    ('roadmap', coalesce(ln.n, 0), coalesce(ln.n, 0) > 0),
    ('summary', coalesce(yn.n, 0), coalesce(yn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$$;
