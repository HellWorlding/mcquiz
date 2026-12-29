-- 의미 있는 주소 1/4: 주소 키워드(slug) 열, 옛 키워드 기록, 새 항목 기본 키워드, 적용·채우기 함수.
-- 되돌리기: supabase/rollback/20261229100009_catalog_slugs_down.sql
-- 확장 단계라 열은 null 을 허용한다. 지금 있는 행은 승인된 목록을 CLI(slugs apply)로 넣고, 남은 것은 slugs fill 로 규칙대로 채운다.
--   제한 과목 이름이 저장소에 남지 않게 값은 여기 쓰지 않는다. 배포 때 긴 잠금을 피하려고 채우기는 여기서 돌리지 않는다.
-- 채우기가 끝나면 별도 PR 에서 not null 로 바꾼다(전환 단계).
-- 대분류·과목·단원의 기록·트리거·함수는 catalog, 레슨은 curriculum 스키마 안에서 끝낸다(다른 스키마 표를 쓰지 않는다).
-- 레슨 주소는 `…/<단원>/lesson/<레슨 키워드>` 처럼 lesson 구간을 따로 둔다 → 하위 단원과 레슨 키워드가 같아도 겹치지 않는다(단원 키워드 lesson 은 예약).
-- 키워드 규칙은 src/contexts/catalog/domain/slug.ts(slugBase)와 같다. 한쪽을 고치면 다른 쪽도 고친다.
set local lock_timeout = '5s';

-- 1. 열·형식·범위 안 고유
alter table catalog.categories add column slug text;
alter table catalog.subjects add column slug text;
alter table catalog.units add column slug text;
alter table curriculum.lessons add column slug text;
alter table catalog.categories add constraint categories_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60);
-- etc 는 대분류 없는 과목 묶음("기타") 자리다
alter table catalog.categories add constraint categories_slug_reserved_check check (slug <> 'etc');
alter table catalog.subjects add constraint subjects_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60);
-- my- 는 개인 과목 전용이고 개인 과목은 반드시 my- 로 시작한다: 개인 과목과 공개·제한 과목의 키워드가 서로 섞이지 않는다
alter table catalog.subjects add constraint subjects_slug_personal_check check ((owner_id is not null) = (slug like 'my-%'));
alter table catalog.units add constraint units_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60);
-- lesson 은 레슨 주소 구간(…/<단원>/lesson/<레슨>) 자리다
alter table catalog.units add constraint units_slug_reserved_check check (slug <> 'lesson');
alter table curriculum.lessons add constraint lessons_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60);
-- 공개·제한 과목은 그들끼리 고유(대분류를 옮겨도 겹치지 않는다), 개인 과목은 주인별로 고유(접미 번호가 남의 과목 수를 드러내지 않게).
-- 단원은 같은 부모 안, 레슨은 같은 단원 안(unit_id 는 not null, 단원×트랙마다 한 편)
create unique index categories_slug_key on catalog.categories (slug) where slug is not null;
create unique index subjects_slug_key on catalog.subjects (slug) where slug is not null and owner_id is null;
create unique index subjects_personal_slug_key on catalog.subjects (owner_id, slug) where slug is not null and owner_id is not null;
create unique index units_slug_key on catalog.units (subject_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), slug) where slug is not null;
create unique index lessons_slug_key on curriculum.lessons (unit_id, slug) where slug is not null;
comment on column catalog.categories.slug is '주소 키워드(영어). 전체에서 고유, etc 는 예약. 바꾸면 옛 값은 catalog.slug_history 로';
comment on column catalog.subjects.slug is '주소 키워드(영어). 공개·제한 과목끼리 고유, 개인 과목은 주인별 고유이고 my- 로 시작한다. 바꾸면 옛 값은 catalog.slug_history 로';
comment on column catalog.units.slug is '주소 키워드(영어). 같은 과목·같은 부모 단원 안에서 고유, lesson 은 예약';
comment on column curriculum.lessons.slug is '주소 키워드(영어). 같은 단원 안에서 고유. 바꾸면 옛 값은 curriculum.slug_history 로';

-- 2. 옛 키워드 기록(대분류·과목·단원). 범위(scope_id): 대분류·과목 null, 단원 = coalesce(parent_id, subject_id). 레슨은 5절.
create table catalog.slug_history (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('category', 'subject', 'unit')),
  entity_id uuid not null,
  scope_id uuid,
  old_slug text not null,
  created_at timestamptz not null default clock_timestamp(),
  seq bigint generated always as identity -- 같은 트랜잭션 안의 여러 변경도 순서가 남는다(찾기는 가장 큰 seq)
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

-- 옛 키워드 → 항목 id (가장 최근 기록). 지금 키워드로 먼저 찾고, 없을 때 부른다. invoker 라 읽을 수 없는 항목은 null.
-- 범위는 단원만 넘긴다(대분류·과목은 생략 = null)
create function catalog.resolve_old_slug(p_kind text, p_slug text, p_scope uuid default null)
returns uuid language sql stable security invoker set search_path = '' as $$
  select h.entity_id from catalog.slug_history h
  where h.kind = p_kind and h.old_slug = p_slug
    and (h.scope_id = p_scope or (p_scope is null and h.scope_id is null))
  order by h.seq desc
  limit 1
$$;
revoke all on function catalog.resolve_old_slug(text, text, uuid) from public, anon;
grant execute on function catalog.resolve_old_slug(text, text, uuid) to authenticated, service_role;

-- 3. 기본 키워드 (slugBase 와 같은 규칙): 유니코드 공백은 보통 공백으로, ASCII 소문자 낱말 4개·40자,
--    단원 ch01-·레슨 l05- 접두, 없으면 u-<id 앞 6자>. 과목: 개인 과목은 my-<기본>, 다른 과목은 앞의 my 낱말을 뗀다.
--    표를 읽지 않는 순수 함수라 curriculum 트리거도 부른다
create function catalog.slug_base(p_kind text, p_name text, p_no int, p_id uuid, p_personal boolean default false)
returns text language plpgsql immutable set search_path = '' as $$
declare
  nm text := regexp_replace(p_name, '[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]', ' ', 'g'); -- 정규식 \uXXXX 이스케이프(TS UNICODE_SPACE 와 같은 집합)
  lead text[] := case when p_kind in ('unit', 'lesson') then regexp_match(nm, '^[ \t\n\v\f\r]*([0-9]{1,3})[ \t\n\v\f\r]*(장|강)') end;
  n int := case when p_kind in ('unit', 'lesson') then coalesce(p_no, lead[1]::int) end;
  w text[] := array_remove(regexp_split_to_array(btrim(regexp_replace(regexp_replace(
    translate(nm, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), '[''’]', '', 'g'), '[^a-z0-9]+', ' ', 'g')), ' '), '');
  len int;
  s text;
  pre text;
begin
  if n < 0 then n := null; end if;
  len := coalesce(array_length(w, 1), 0);
  if n is not null and len >= 2 and w[1] = any (array['chapter', 'ch', 'unit', 'lesson', 'part', 'day', 'set'])
     and (case when w[2] ~ '^[0-9]+$' then w[2]::numeric = n else false end) then
    w := w[3:];
  elsif n is not null and len >= 1 and (case when w[1] ~ '^[0-9]+$' then w[1]::numeric = n else false end) then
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

-- 4. 범위 안에서 비어 있는 키워드: base 가 쓰였으면 -2, -3 … (대분류는 etc, 단원은 lesson 도 쓰인 것으로 본다).
--    범위: 대분류 전체, 과목은 주인(공개·제한은 주인 없음 하나), 단원은 (과목, 부모). 범위별 잠금으로 동시 쓰기를 한 줄로 세운다.
--    definer: 호출자가 못 읽는 같은 범위 행과도 겹치지 않게 본다(과목 범위가 주인별이라 남의 개인 과목은 보지 않는다)
create function catalog.lock_slug_scope(p_kind text, p_row jsonb)
returns void language sql volatile set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('catalog.slug:' || p_kind || ':' || coalesce(case p_kind
    when 'subject' then p_row->>'owner_id'
    when 'unit' then (p_row->>'subject_id') || ':' || coalesce(p_row->>'parent_id', '00000000-0000-0000-0000-000000000000')
  end, ''), 0))
$$;
revoke all on function catalog.lock_slug_scope(text, jsonb) from public, anon, authenticated;

create function catalog.free_slug(p_kind text, p_id uuid, p_row jsonb, p_base text)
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
revoke all on function catalog.free_slug(text, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function catalog.free_slug(text, uuid, jsonb, text) to service_role;

-- 트리거 하나를 catalog 세 표에 단다(인자 = 종류). definer 라 기록 표에 쓴다.
--    BEFORE: 키워드 없이 넣으면 기본 키워드, 단원을 다른 부모로 옮겨 겹치면 -2, -3.
--    AFTER UPDATE: 키워드가 바뀌거나 범위가 바뀌면 옛 (범위, 키워드)를 기록한다.
create function catalog.slug_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  k text := tg_argv[0];
  r jsonb := to_jsonb(new);
  o jsonb;
  scope uuid := case k when 'unit' then coalesce((r->>'parent_id')::uuid, (r->>'subject_id')::uuid) end;
  old_scope uuid;
begin
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    old_scope := case k when 'unit' then coalesce((o->>'parent_id')::uuid, (o->>'subject_id')::uuid) end;
  end if;
  if tg_when = 'AFTER' then
    if old.slug is not null and (new.slug is distinct from old.slug or scope is distinct from old_scope) then
      insert into catalog.slug_history (kind, entity_id, scope_id, old_slug) values (k, old.id, old_scope, old.slug);
    end if;
    return null;
  end if;
  if tg_op = 'UPDATE' and new.slug is null then return new; end if;
  -- 명시 키워드도 기본값 만들기와 같은 범위 잠금을 잡는다(동시 기본값 삽입이 같은 값을 골라 23505 로 실패하지 않게)
  if (tg_op = 'INSERT' and new.slug is not null) or (tg_op = 'UPDATE' and new.slug is distinct from old.slug) then
    perform catalog.lock_slug_scope(k, r);
    return new;
  end if;
  if tg_op = 'UPDATE' and scope is not distinct from old_scope then return new; end if;
  new.slug := catalog.free_slug(k, new.id, r,
    coalesce(new.slug, catalog.slug_base(k, coalesce(r->>'name', r->>'title'), (r->>'no')::int, new.id, r->>'owner_id' is not null)));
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

-- 승인 목록 적용(service role 전용, CLI slugs apply). 한 트랜잭션: 바뀌는 행을 먼저 비우고(맞바꾸기·이어 바꾸기, 옛 값은 트리거가 기록) 새 값을 넣는다.
-- 이미 같은 값인 행은 건드리지 않으므로 같은 파일로 다시 불러도 안전하다. 같은 id 두 번·없는 id·개인 과목과 그 단원이 있으면
-- 오류로 아무것도 바꾸지 않는다(CLI 가 먼저 검사하지만 함수도 지킨다). 형식·겹침 오류도 전부 되돌린다.
create function catalog.apply_slugs(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  n_cat int; n_sub int; n_unit int;
begin
  if exists (select 1 from jsonb_to_recordset(coalesce(p->'categories', '[]')) x(id uuid) group by x.id having count(*) > 1)
     or exists (select 1 from jsonb_to_recordset(coalesce(p->'subjects', '[]')) x(id uuid) group by x.id having count(*) > 1)
     or exists (select 1 from jsonb_to_recordset(coalesce(p->'units', '[]')) x(id uuid) group by x.id having count(*) > 1) then
    raise exception 'apply_slugs: 같은 id 가 두 번 있습니다' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(coalesce(p->'categories', '[]')) x(id uuid)
             where not exists (select 1 from catalog.categories c where c.id = x.id))
     or exists (select 1 from jsonb_to_recordset(coalesce(p->'subjects', '[]')) x(id uuid)
             where not exists (select 1 from catalog.subjects s where s.id = x.id and s.owner_id is null))
     or exists (select 1 from jsonb_to_recordset(coalesce(p->'units', '[]')) x(id uuid)
             where not exists (select 1 from catalog.units u join catalog.subjects s on s.id = u.subject_id where u.id = x.id and s.owner_id is null)) then
    raise exception 'apply_slugs: 없는 id 이거나 개인 과목의 항목입니다' using errcode = '22023';
  end if;
  update catalog.categories t set slug = null from jsonb_to_recordset(coalesce(p->'categories', '[]')) x(id uuid, slug text)
    where t.id = x.id and x.slug is not null and t.slug is distinct from x.slug;
  update catalog.subjects t set slug = null from jsonb_to_recordset(coalesce(p->'subjects', '[]')) x(id uuid, slug text)
    where t.id = x.id and t.owner_id is null and x.slug is not null and t.slug is distinct from x.slug;
  update catalog.units t set slug = null from jsonb_to_recordset(coalesce(p->'units', '[]')) x(id uuid, slug text)
    where t.id = x.id and x.slug is not null and t.slug is distinct from x.slug;
  update catalog.categories t set slug = x.slug from jsonb_to_recordset(coalesce(p->'categories', '[]')) x(id uuid, slug text)
    where t.id = x.id and x.slug is not null and t.slug is null;
  get diagnostics n_cat = row_count;
  update catalog.subjects t set slug = x.slug from jsonb_to_recordset(coalesce(p->'subjects', '[]')) x(id uuid, slug text)
    where t.id = x.id and t.owner_id is null and x.slug is not null and t.slug is null;
  get diagnostics n_sub = row_count;
  update catalog.units t set slug = x.slug from jsonb_to_recordset(coalesce(p->'units', '[]')) x(id uuid, slug text)
    where t.id = x.id and x.slug is not null and t.slug is null;
  get diagnostics n_unit = row_count;
  return jsonb_build_object('categories', n_cat, 'subjects', n_sub, 'units', n_unit);
end $$;
revoke all on function catalog.apply_slugs(jsonb) from public, anon, authenticated;
grant execute on function catalog.apply_slugs(jsonb) to service_role;

-- 빈 키워드 채우기(service role 전용, CLI slugs fill). 트리거가 못 본 기존 행(개인 과목과 그 단원 포함)에 규칙대로 넣는다.
-- 순서는 범위별로 묶어(과목은 주인, 단원은 (과목, 부모)) 그 안에서 (created_at, id) 다: 잠금을 범위별로 차례로 잡고, 같은 상태면 같은 결과다.
-- 반입이 없는 한가한 때, apply 뒤에 돌린다. p_dry_run 이면 빈 개수만 센다
create function catalog.fill_missing_slugs(p_dry_run boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  r record;
  n_cat int := 0; n_sub int := 0; n_unit int := 0;
begin
  if p_dry_run then
    return jsonb_build_object(
      'categories', (select count(*) from catalog.categories where slug is null),
      'subjects', (select count(*) from catalog.subjects where slug is null),
      'units', (select count(*) from catalog.units where slug is null));
  end if;
  for r in select * from catalog.categories where slug is null order by created_at, id loop
    update catalog.categories set slug = catalog.free_slug('category', r.id, to_jsonb(r), catalog.slug_base('category', r.name, null, r.id)) where id = r.id;
    n_cat := n_cat + 1;
  end loop;
  for r in select * from catalog.subjects where slug is null order by owner_id nulls first, created_at, id loop
    update catalog.subjects set slug = catalog.free_slug('subject', r.id, to_jsonb(r), catalog.slug_base('subject', r.name, null, r.id, r.owner_id is not null)) where id = r.id;
    n_sub := n_sub + 1;
  end loop;
  for r in select * from catalog.units where slug is null order by subject_id, parent_id nulls first, created_at, id loop
    update catalog.units set slug = catalog.free_slug('unit', r.id, to_jsonb(r), catalog.slug_base('unit', r.title, r.no, r.id)) where id = r.id;
    n_unit := n_unit + 1;
  end loop;
  return jsonb_build_object('categories', n_cat, 'subjects', n_sub, 'units', n_unit);
end $$;
revoke all on function catalog.fill_missing_slugs(boolean) from public, anon, authenticated;
grant execute on function catalog.fill_missing_slugs(boolean) to service_role;

-- 5. 레슨: 기록 표·찾기·트리거·적용·채우기를 curriculum 안에 둔다. 범위(scope_id) = 그때의 unit_id
create table curriculum.slug_history (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null,
  scope_id uuid not null,
  old_slug text not null,
  created_at timestamptz not null default clock_timestamp(),
  seq bigint generated always as identity -- 같은 트랜잭션 안의 여러 변경도 순서가 남는다(찾기는 가장 큰 seq)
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
  order by h.seq desc
  limit 1
$$;
revoke all on function curriculum.resolve_old_lesson_slug(uuid, text) from public, anon;
grant execute on function curriculum.resolve_old_lesson_slug(uuid, text) to authenticated, service_role;

-- catalog.free_slug 와 같은 일을 레슨에 한다(같은 단원 안). 읽고 쓰는 표는 curriculum 것뿐이다
create function curriculum.free_lesson_slug(p_id uuid, p_unit uuid, p_base text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  cand text := p_base;
  i int := 1;
begin
  perform pg_advisory_xact_lock(hashtextextended('curriculum.lesson_slug:' || p_unit::text, 0));
  while exists (select 1 from curriculum.lessons l where l.unit_id = p_unit and l.slug = cand and l.id <> p_id) loop
    i := i + 1;
    cand := rtrim(left(p_base, 60 - char_length(i::text) - 1), '-') || '-' || i;
  end loop;
  return cand;
end $$;
revoke all on function curriculum.free_lesson_slug(uuid, uuid, text) from public, anon, authenticated;
grant execute on function curriculum.free_lesson_slug(uuid, uuid, text) to service_role;

create function curriculum.lesson_slug_trigger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_when = 'AFTER' then
    if old.slug is not null and (new.slug is distinct from old.slug or new.unit_id is distinct from old.unit_id) then
      insert into curriculum.slug_history (entity_id, scope_id, old_slug) values (old.id, old.unit_id, old.slug);
    end if;
    return null;
  end if;
  if tg_op = 'UPDATE' and new.slug is null then return new; end if;
  -- 명시 키워드도 같은 단원 잠금을 잡는다(free_lesson_slug 와 같은 키)
  if (tg_op = 'INSERT' and new.slug is not null) or (tg_op = 'UPDATE' and new.slug is distinct from old.slug) then
    perform pg_advisory_xact_lock(hashtextextended('curriculum.lesson_slug:' || new.unit_id::text, 0));
    return new;
  end if;
  if tg_op = 'UPDATE' and new.unit_id = old.unit_id then return new; end if;
  new.slug := curriculum.free_lesson_slug(new.id, new.unit_id, coalesce(new.slug, catalog.slug_base('lesson', new.title, null, new.id)));
  return new;
end $$;
revoke all on function curriculum.lesson_slug_trigger() from public, anon, authenticated;

create trigger lessons_slug before insert or update of slug, unit_id on curriculum.lessons
  for each row execute function curriculum.lesson_slug_trigger();
create trigger lessons_slug_history after update of slug, unit_id on curriculum.lessons
  for each row execute function curriculum.lesson_slug_trigger();

-- 레슨 승인 목록 적용(catalog.apply_slugs 와 같은 방식, p->'lessons'). 다시 불러도 안전하다.
-- 개인 과목 판정에 catalog.subjects 를 읽기만 한다(쓰는 표는 curriculum 것뿐)
create function curriculum.apply_lesson_slugs(p jsonb)
returns int language plpgsql security invoker set search_path = '' as $$
declare
  n int;
begin
  if exists (select 1 from jsonb_to_recordset(coalesce(p->'lessons', '[]')) x(id uuid) group by x.id having count(*) > 1) then
    raise exception 'apply_lesson_slugs: 같은 id 가 두 번 있습니다' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(coalesce(p->'lessons', '[]')) x(id uuid)
             where not exists (select 1 from curriculum.lessons l join catalog.subjects s on s.id = l.subject_id where l.id = x.id and s.owner_id is null)) then
    raise exception 'apply_lesson_slugs: 없는 id 이거나 개인 과목의 레슨입니다' using errcode = '22023';
  end if;
  update curriculum.lessons t set slug = null from jsonb_to_recordset(coalesce(p->'lessons', '[]')) x(id uuid, slug text)
    where t.id = x.id and x.slug is not null and t.slug is distinct from x.slug;
  update curriculum.lessons t set slug = x.slug from jsonb_to_recordset(coalesce(p->'lessons', '[]')) x(id uuid, slug text)
    where t.id = x.id and x.slug is not null and t.slug is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function curriculum.apply_lesson_slugs(jsonb) from public, anon, authenticated;
grant execute on function curriculum.apply_lesson_slugs(jsonb) to service_role;

-- 레슨 빈 키워드 채우기(catalog.fill_missing_slugs 와 같은 방식, 단원별로 묶음). 레슨의 updated_at 도 바뀐다(guard_content_row)
create function curriculum.fill_missing_lesson_slugs(p_dry_run boolean default false)
returns int language plpgsql security invoker set search_path = '' as $$
declare
  r record;
  n int := 0;
begin
  if p_dry_run then
    return (select count(*) from curriculum.lessons where slug is null);
  end if;
  for r in select id, unit_id, title from curriculum.lessons where slug is null order by unit_id, created_at, id loop
    update curriculum.lessons set slug = curriculum.free_lesson_slug(r.id, r.unit_id, catalog.slug_base('lesson', r.title, null, r.id)) where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function curriculum.fill_missing_lesson_slugs(boolean) from public, anon, authenticated;
grant execute on function curriculum.fill_missing_lesson_slugs(boolean) to service_role;
