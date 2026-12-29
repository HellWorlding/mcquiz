-- 되돌리기(수동 실행): 주소 키워드 열·옛 키워드 기록·기본 키워드 트리거 (20261229100009_catalog_slugs).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261229100009_catalog_slugs_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261229100009
-- 순서: 이 파일보다 뒤 타임스탬프의 롤백을 먼저 실행한다(주소 2/4 라우트가 slug 를 읽기 시작했으면 그 앱을 먼저 되돌린다).
-- 잃는 것: CLI(slugs apply)로 넣은 키워드와 옛 키워드 기록(catalog·curriculum 두 표)이 모두 사라진다. 되살리려면 승인 목록으로 다시 apply 한다.
begin;
set local lock_timeout = '5s';
drop trigger if exists categories_slug on catalog.categories;
drop trigger if exists categories_slug_history on catalog.categories;
drop trigger if exists subjects_slug on catalog.subjects;
drop trigger if exists subjects_slug_history on catalog.subjects;
drop trigger if exists units_slug on catalog.units;
drop trigger if exists units_slug_history on catalog.units;
drop trigger if exists lessons_slug on curriculum.lessons;
drop trigger if exists lessons_slug_history on curriculum.lessons;
drop function if exists curriculum.fill_missing_lesson_slugs(boolean);
drop function if exists curriculum.apply_lesson_slugs(jsonb);
drop function if exists curriculum.lesson_slug_trigger();
drop function if exists curriculum.free_lesson_slug(uuid, uuid, text);
drop function if exists curriculum.resolve_old_lesson_slug(uuid, text);
drop table if exists curriculum.slug_history;
drop function if exists catalog.fill_missing_slugs(boolean);
drop function if exists catalog.apply_slugs(jsonb);
drop function if exists catalog.slug_trigger();
drop function if exists catalog.free_slug(text, uuid, jsonb, text);
drop function if exists catalog.lock_slug_scope(text, jsonb);
drop function if exists catalog.slug_base(text, text, int, uuid, boolean);
drop function if exists catalog.resolve_old_slug(text, text, uuid);
drop table if exists catalog.slug_history;
alter table catalog.categories drop column if exists slug;
alter table catalog.subjects drop column if exists slug;
alter table catalog.units drop column if exists slug;
alter table curriculum.lessons drop column if exists slug;
commit;
