-- 20261212215900_curriculum_lesson_images 되돌리기 (학습 모드 11/19).
-- 실행: psql -f 또는 supabase 대시보드 SQL. 그 뒤 `supabase migration repair --status reverted 20261212215900`.
-- 순서: 그림을 올리는·읽는 코드(조각 11·15)를 먼저 되돌린다. 조각 10 의 롤백과는 독립이다.
-- 주의: 버킷은 파일이 남아 있으면 SQL 로 지워지지 않는다. 먼저 대시보드 Storage 나 API(emptyBucket)로 비운다.
drop policy if exists "lesson-images: read readable or editor" on storage.objects;
drop policy if exists "lesson-images: editor insert" on storage.objects;
drop policy if exists "lesson-images: editor delete" on storage.objects;
delete from storage.buckets where id = 'lesson-images';
