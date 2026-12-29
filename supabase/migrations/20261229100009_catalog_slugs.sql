-- 의미 있는 주소 1/4: 주소 키워드(slug) 열, 옛 키워드 기록, 새 항목 기본 키워드.
-- 되돌리기: supabase/rollback/20261229100009_catalog_slugs_down.sql
-- 확장 단계라 열은 null 을 허용한다. 지금 있는 행은 승인된 목록을 CLI(slugs apply)로 채운다 — 제한 과목 이름이 저장소에 남지 않게 값은 여기 쓰지 않는다.
-- 채우기가 끝나면 별도 PR 에서 not null 로 바꾼다(전환 단계).
-- 대분류·과목·단원의 기록·트리거는 catalog, 레슨은 curriculum 스키마 안에서 끝낸다(다른 스키마 표를 쓰지 않는다).
-- 키워드 규칙은 src/contexts/catalog/domain/slug.ts(slugBase)와 같다. 한쪽을 고치면 다른 쪽도 고친다.

-- 1. 열·형식·범위 안 고유
alter table catalog.categories add column slug text;
alter table catalog.subjects add column slug text;
alter table catalog.units add column slug text;
alter table curriculum.lessons add column slug text;
alter table catalog.categories add constraint categories_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60);
alter table catalog.subjects add constraint subjects_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60);
-- my- 는 개인 과목 전용: 개인 과목이 공개·제한 과목의 자연스러운 키워드를 먼저 차지할 수 없다
alter table catalog.subjects add constraint subjects_slug_personal_check check (owner_id is not null or slug not like 'my-%');
alter table catalog.units add constraint units_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60);
alter table curriculum.lessons add constraint lessons_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60);
-- 과목은 전체에서 고유(대분류를 옮겨도 겹치지 않는다). 단원은 같은 부모 안, 레슨은 같은 단원 안(unit_id 는 not null, 단원×트랙마다 한 편)
create unique index categories_slug_key on catalog.categories (slug) where slug is not null;
create unique index subjects_slug_key on catalog.subjects (slug) where slug is not null;
create unique index units_slug_key on catalog.units (subject_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), slug) where slug is not null;
create unique index lessons_slug_key on curriculum.lessons (unit_id, slug) where slug is not null;
comment on column catalog.categories.slug is '주소 키워드(영어). 전체에서 고유. 바꾸면 옛 값은 catalog.slug_history 로';
comment on column catalog.subjects.slug is '주소 키워드(영어). 전체에서 고유. 개인 과목만 my- 로 시작한다. 바꾸면 옛 값은 catalog.slug_history 로';
comment on column catalog.units.slug is '주소 키워드(영어). 같은 과목·같은 부모 단원 안에서 고유';
comment on column curriculum.lessons.slug is '주소 키워드(영어). 같은 단원 안에서 고유. 바꾸면 옛 값은 curriculum.slug_history 로';

-- 2. 옛 키워드 기록(대분류·과목·단원). 범위(scope_id): 대분류·과목 null, 단원 = coalesce(parent_id, subject_id). 레슨은 5절.
create table catalog.slug_history (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('category', 'subject', 'unit')),
  entity_id uuid not null,
  scope_id uuid,
  old_slug text not null,
  created_at timestamptz not null default now()
);
comment on table catalog.slug_history is '옛 주소 키워드: 키워드를 바꾸거나 단원을 다른 부모로 옮기면 옛 값을 남겨 옛 주소를 새 주소로 넘긴다. 쓰기는 트리거·service role 만';
create index slug_history_lookup_idx on catalog.slug_history (kind, scope_id, old_slug);

alter table catalog.slug_history enable row level security;
revoke all on catalog.slug_history from anon, authenticated, public;
grant select on catalog.slug_history to authenticated;
grant all on catalog.slug_history to service_role;
-- 읽기: 그 항목을 읽을 수 있을 때만(각 표의 RLS 를 그대로 탄다). 하위 질의는 행과 무관해 쿼리당 1회 평가된다
create policy "slug_history: read if entity readable" on catalog.slug_history for select to authenticated
  using (
    (kind = 'category' and entity_id in (select c.id from catalog.categories c))
    or (kind = 'subject' and entity_id in (select access.readable_subject_ids()))
    or (kind = 'unit' and entity_id in (select u.id from catalog.units u))
  );

-- 옛 키워드 → 항목 id (가장 최근 기록). 지금 키워드로 먼저 찾고, 없을 때 부른다. invoker 라 읽을 수 없는 항목은 null
create function catalog.resolve_old_slug(p_kind text, p_scope uuid, p_slug text)
returns uuid language sql stable security invoker set search_path = '' as $$
  select h.entity_id from catalog.slug_history h
  where h.kind = p_kind and h.old_slug = p_slug
    and (h.scope_id = p_scope or (p_scope is null and h.scope_id is null))
  order by h.created_at desc, h.id desc
  limit 1
$$;
revoke all on function catalog.resolve_old_slug(text, uuid, text) from public, anon;
grant execute on function catalog.resolve_old_slug(text, uuid, text) to authenticated, service_role;

-- 3. 기본 키워드 (slugBase 와 같은 규칙): ASCII 소문자 낱말 4개·40자, 단원 ch01-·레슨 l05- 접두, 없으면 u-<id 앞 6자>.
--    과목: 개인 과목은 my-<기본>, 다른 과목은 앞의 my 낱말을 뗀다. 표를 읽지 않는 순수 함수라 curriculum 트리거도 부른다
create function catalog.slug_base(p_kind text, p_name text, p_no int, p_id uuid, p_personal boolean default false)
returns text language plpgsql immutable set search_path = '' as $$
declare
  lead text[] := case when p_kind in ('unit', 'lesson') then regexp_match(p_name, '^\s*(\d{1,3})\s*(장|강)') end;
  n int := case when p_kind in ('unit', 'lesson') then coalesce(p_no, lead[1]::int) end;
  w text[] := array_remove(regexp_split_to_array(btrim(regexp_replace(regexp_replace(
    translate(p_name, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), '[''’]', '', 'g'), '[^a-z0-9]+', ' ', 'g')), ' '), '');
  len int;
  s text;
  pre text;
begin
  if n < 0 then n := null; end if;
  len := coalesce(array_length(w, 1), 0);
  if n is not null and len >= 2 and w[1] = any (array['chapter', 'ch', 'unit', 'lesson', 'part', 'day', 'set'])
     and (case when w[2] ~ '^\d+$' then w[2]::numeric = n else false end) then
    w := w[3:];
  elsif n is not null and len >= 1 and (case when w[1] ~ '^\d+$' then w[1]::numeric = n else false end) then
    w := w[2:];
  end if;
  w := w[1:4];
  s := coalesce(array_to_string(w, '-'), '');
  while char_length(s) > 40 and array_length(w, 1) > 1 loop
    w := w[1:array_length(w, 1) - 1];
    s := array_to_string(w, '-');
  end loop;
  s := left(s, 40);
  if p_kind = 'subject' then
    while s = 'my' or s like 'my-%' loop s := substr(s, 4); end loop;
    if p_personal then return 'my-' || coalesce(nullif(s, ''), 'u-' || left(replace(lower(p_id::text), '-', ''), 6)); end if;
  end if;
  pre := case when n is not null then (case when p_kind = 'unit' then 'ch' else 'l' end) || (case when n < 10 then '0' else '' end) || n end;
  if pre is not null and s <> '' then return pre || '-' || s; end if;
  return coalesce(pre, nullif(s, ''), 'u-' || left(replace(lower(p_id::text), '-', ''), 6));
end $$;
revoke all on function catalog.slug_base(text, text, int, uuid, boolean) from public, anon, authenticated;
grant execute on function catalog.slug_base(text, text, int, uuid, boolean) to service_role;

-- 4. 트리거 하나를 catalog 세 표에 단다(인자 = 종류). definer: 호출자가 못 읽는 같은 범위 행(남의 개인 과목 등)과도 겹치지 않게 보고, 기록 표에 쓴다.
--    BEFORE: 키워드 없이 넣으면 기본 키워드, 단원을 다른 부모로 옮겨 겹치면 -2, -3. 범위별 잠금으로 동시 삽입을 한 줄로 세운다.
--    AFTER UPDATE: 키워드가 바뀌거나 범위가 바뀌면 옛 (범위, 키워드)를 기록한다.
create function catalog.slug_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  k text := tg_argv[0];
  r jsonb := to_jsonb(new);
  scope uuid := case k when 'unit' then coalesce((r->>'parent_id')::uuid, (r->>'subject_id')::uuid) end;
  old_scope uuid;
  base text;
  i int := 1;
begin
  if tg_op = 'UPDATE' then
    r := to_jsonb(old);
    old_scope := case k when 'unit' then coalesce((r->>'parent_id')::uuid, (r->>'subject_id')::uuid) end;
    r := to_jsonb(new);
  end if;
  if tg_when = 'AFTER' then
    if old.slug is not null and (new.slug is distinct from old.slug or scope is distinct from old_scope) then
      insert into catalog.slug_history (kind, entity_id, scope_id, old_slug) values (k, old.id, old_scope, old.slug);
    end if;
    return null;
  end if;
  if tg_op = 'INSERT' and new.slug is not null then return new; end if;
  if tg_op = 'UPDATE' and (new.slug is null or new.slug is distinct from old.slug or scope is not distinct from old_scope) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('catalog.slug:' || k || ':' || coalesce(scope::text, ''), 0));
  base := coalesce(new.slug, catalog.slug_base(k, coalesce(r->>'name', r->>'title'), (r->>'no')::int, new.id, r->>'owner_id' is not null));
  new.slug := base;
  while (case k
    when 'category' then exists (select 1 from catalog.categories c where c.slug = new.slug and c.id <> new.id)
    when 'subject' then exists (select 1 from catalog.subjects s where s.slug = new.slug and s.id <> new.id)
    else exists (select 1 from catalog.units u where u.slug = new.slug and u.id <> new.id
      and u.subject_id = (r->>'subject_id')::uuid and u.parent_id is not distinct from (r->>'parent_id')::uuid)
  end) loop
    i := i + 1;
    new.slug := rtrim(left(base, 60 - char_length(i::text) - 1), '-') || '-' || i;
  end loop;
  return new;
end $$;
revoke all on function catalog.slug_trigger() from public, anon, authenticated;

create trigger categories_slug before insert or update of slug on catalog.categories
  for each row execute function catalog.slug_trigger('category');
create trigger categories_slug_history after update of slug on catalog.categories
  for each row execute function catalog.slug_trigger('category');
create trigger subjects_slug before insert or update of slug on catalog.subjects
  for each row execute function catalog.slug_trigger('subject');
create trigger subjects_slug_history after update of slug on catalog.subjects
  for each row execute function catalog.slug_trigger('subject');
create trigger units_slug before insert or update of slug, parent_id, subject_id on catalog.units
  for each row execute function catalog.slug_trigger('unit');
create trigger units_slug_history after update of slug, parent_id, subject_id on catalog.units
  for each row execute function catalog.slug_trigger('unit');

-- 5. 레슨: 기록 표·찾기 함수·트리거를 curriculum 안에 둔다. 범위(scope_id) = 그때의 unit_id
create table curriculum.slug_history (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null,
  scope_id uuid not null,
  old_slug text not null,
  created_at timestamptz not null default now()
);
comment on table curriculum.slug_history is '레슨의 옛 주소 키워드: 키워드를 바꾸거나 다른 단원으로 옮기면 옛 (단원, 키워드)를 남긴다. 쓰기는 트리거·service role 만';
create index lesson_slug_history_lookup_idx on curriculum.slug_history (scope_id, old_slug);

alter table curriculum.slug_history enable row level security;
revoke all on curriculum.slug_history from anon, authenticated, public;
grant select on curriculum.slug_history to authenticated;
grant all on curriculum.slug_history to service_role;
-- 읽기: 그 레슨을 읽을 수 있을 때만(레슨 RLS: 과목 읽기 + 게시, 편집자는 초안도)
create policy "slug_history: read if lesson readable" on curriculum.slug_history for select to authenticated
  using (entity_id in (select l.id from curriculum.lessons l));

create function curriculum.resolve_old_lesson_slug(p_unit uuid, p_slug text)
returns uuid language sql stable security invoker set search_path = '' as $$
  select h.entity_id from curriculum.slug_history h
  where h.scope_id = p_unit and h.old_slug = p_slug
  order by h.created_at desc, h.id desc
  limit 1
$$;
revoke all on function curriculum.resolve_old_lesson_slug(uuid, text) from public, anon;
grant execute on function curriculum.resolve_old_lesson_slug(uuid, text) to authenticated, service_role;

-- catalog.slug_trigger 와 같은 일을 레슨에 한다. 읽고 쓰는 표는 curriculum 것뿐이다
create function curriculum.lesson_slug_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  base text;
  i int := 1;
begin
  if tg_when = 'AFTER' then
    if old.slug is not null and (new.slug is distinct from old.slug or new.unit_id is distinct from old.unit_id) then
      insert into curriculum.slug_history (entity_id, scope_id, old_slug) values (old.id, old.unit_id, old.slug);
    end if;
    return null;
  end if;
  if tg_op = 'INSERT' and new.slug is not null then return new; end if;
  if tg_op = 'UPDATE' and (new.slug is null or new.slug is distinct from old.slug or new.unit_id = old.unit_id) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('curriculum.lesson_slug:' || new.unit_id::text, 0));
  base := coalesce(new.slug, catalog.slug_base('lesson', new.title, null, new.id));
  new.slug := base;
  while exists (select 1 from curriculum.lessons l where l.unit_id = new.unit_id and l.slug = new.slug and l.id <> new.id) loop
    i := i + 1;
    new.slug := rtrim(left(base, 60 - char_length(i::text) - 1), '-') || '-' || i;
  end loop;
  return new;
end $$;
revoke all on function curriculum.lesson_slug_trigger() from public, anon, authenticated;

create trigger lessons_slug before insert or update of slug, unit_id on curriculum.lessons
  for each row execute function curriculum.lesson_slug_trigger();
create trigger lessons_slug_history after update of slug, unit_id on curriculum.lessons
  for each row execute function curriculum.lesson_slug_trigger();
