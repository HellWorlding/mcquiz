-- 20261213020051_curriculum_lesson_images_exact_read 되돌리기: 옛(부분 문자열 일치) 읽기 정책으로 복원한다. 보안 결함이 되살아나므로 임시 용도로만.
drop policy if exists "lesson-images: read readable or editor" on storage.objects;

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
        and position('mcq-image:' || name in l.body_md) > 0
    )
  )
);
