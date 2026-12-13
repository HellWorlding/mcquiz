-- 학습 모드 11/19 (D-049): 레슨 그림 비공개 버킷 `lesson-images` 와 storage.objects 정책.
-- 경로: <과목 id>/<파일>.<확장자> (폴더 한 단계). 본문은 `mcq-image:<경로>` 로 참조한다.
-- 읽기: 그 과목을 읽을 수 있고, 편집자이거나 그 그림을 본문에서 정확히 그 경로로 참조하는 게시(published) 레슨이 있을 때(부분 문자열 일치 아님). anon(게스트)에는 정책이 없다.
-- 쓰기(올리기·지우기): curriculum.editable_subject_ids() 의 과목만. 고쳐쓰기(update)는 허용하지 않는다(파일 이름은 매번 새로 만든다).
-- 버킷에서도 크기 2MB·MIME(png/jpeg/webp/gif)를 제한한다(서버 검사와 이중).
-- 원격: 이 마이그레이션이 버킷도 만든다. 정책 생성이 권한 오류로 실패하면 캡틴이 대시보드에서 같은 이름의 비공개 버킷을 만들고 정책만 SQL 로 적용한다.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lesson-images', 'lesson-images', false, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "lesson-images: read readable or editor" on storage.objects for select to authenticated
using (
  bucket_id = 'lesson-images'
  and array_length(storage.foldername(name), 1) = 1
  and (storage.foldername(name))[1] in (select r::text from access.readable_subject_ids() r)
  and (
    (storage.foldername(name))[1] in (select e::text from curriculum.editable_subject_ids() e)
    or exists (
      select 1 from curriculum.lessons l
      where l.subject_id::text = (storage.foldername(name))[1]
        and l.status = 'published'
        -- 정확한 경로 일치: 이름의 정규식 메타문자를 이스케이프하고, 뒤에 경로 문자가 이어지지 않아야 한다
        -- (`…/a.png.jpg` 참조가 `…/a.png` 를 열지 못하게). 앞은 경로 문자가 아닌 곳에서 시작해야 한다.
        and l.body_md ~ ('(^|[^A-Za-z0-9._/-])mcq-image:' || regexp_replace(name, '([^A-Za-z0-9_/-])', '\\\1', 'g') || '(?![A-Za-z0-9._/-])')
    )
  )
);

create policy "lesson-images: editor insert" on storage.objects for insert to authenticated
with check (
  bucket_id = 'lesson-images'
  and array_length(storage.foldername(name), 1) = 1
  and (storage.foldername(name))[1] in (select e::text from curriculum.editable_subject_ids() e)
);

create policy "lesson-images: editor delete" on storage.objects for delete to authenticated
using (
  bucket_id = 'lesson-images'
  and (storage.foldername(name))[1] in (select e::text from curriculum.editable_subject_ids() e)
);
