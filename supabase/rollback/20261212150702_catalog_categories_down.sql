-- 롤백: catalog_categories — 대분류 표, 과목의 category_id·short_name, 읽기 모델 함수 둘을 없앤다. 대분류 배정·짧은 이름 값은 사라진다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f <이 파일>
drop function if exists catalog.guest_mode_overview();
drop function if exists catalog.mode_overview();
-- 읽기 정책이 subjects.category_id 를 참조하므로 정책부터 지운다
drop policy if exists "categories: read if has readable subject" on catalog.categories;
drop policy if exists "categories: admin write" on catalog.categories;
alter table catalog.subjects drop constraint if exists subjects_personal_category_check;
alter table catalog.subjects drop constraint if exists subjects_short_name_check;
drop index if exists catalog.subjects_category_id_idx;
alter table catalog.subjects drop column if exists short_name;
alter table catalog.subjects drop column if exists category_id;
drop table if exists catalog.categories;
