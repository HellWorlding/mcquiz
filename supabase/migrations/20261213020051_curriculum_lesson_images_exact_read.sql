-- 레슨 그림 읽기 정책을 정확한 경로 일치로 (보안 수정). 옛 정책은 position() 부분 문자열 일치라 게시 본문의 `…/a.png.jpg` 가 초안 전용 `…/a.png` 를 열었다.
-- 이스케이프한 정규식 + 뒤에 경로 문자([A-Za-z0-9._/-])가 이어지지 않는 경계 + 앞 경계. 대소문자 구분.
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
        -- 정확한 경로 일치: 이름의 정규식 메타문자를 이스케이프하고, 뒤에 경로 문자가 이어지지 않아야 한다
        -- (`…/a.png.jpg` 참조가 `…/a.png` 를 열지 못하게). 앞은 경로 문자가 아닌 곳에서 시작해야 한다.
        and l.body_md ~ ('(^|[^A-Za-z0-9._/-])mcq-image:' || regexp_replace(name, '([^A-Za-z0-9_/-])', '\\\1', 'g') || '(?![A-Za-z0-9._/-])')
    )
  )
);
