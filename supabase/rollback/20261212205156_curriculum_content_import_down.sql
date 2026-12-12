-- 20261212205156_curriculum_content_import 되돌리기 (학습 모드 10/19).
-- 실행: psql -f 또는 supabase 대시보드 SQL. 그 뒤 `supabase migration repair --status reverted 20261212205156`.
-- 순서: 이 조각의 함수를 부르는 코드(조각 15·17, 게스트 요약 화면)를 먼저 되돌린다. 이 파일은 조각 9·8·7 의 롤백보다 먼저 실행한다.
-- 주의: 재반입으로 레슨에서 떼 낸 확인 문항(kind='check', lesson_id null)은 롤백 뒤 일반 읽기 정책으로 돌아가 멤버에게도 보인다.
drop function if exists curriculum.guest_summaries(uuid);
revoke usage on schema curriculum from anon;
drop function if exists curriculum.lesson_checks(uuid);
drop function if exists curriculum.import_lesson(uuid, uuid, uuid, text, text, text, int, jsonb, boolean);
drop function if exists curriculum.plan_check_import(uuid, jsonb);
drop function if exists curriculum.check_question_used(uuid);
drop function if exists learning.trim_lesson_progress(uuid, int);
drop function if exists curriculum.check_signature(text, int, text[]);

drop policy "questions: read" on catalog.questions;
create policy "questions: read" on catalog.questions for select to authenticated
  using (
    subject_id in (select access.readable_subject_ids())
    and (lesson_id is null or lesson_id in (select l.id from curriculum.lessons l))
  );

drop index if exists learning.lesson_progress_lesson_idx;
drop index if exists curriculum.summaries_track_idx;
drop index if exists curriculum.summaries_unit_idx;
drop index if exists curriculum.lessons_track_idx;
drop index if exists curriculum.lessons_created_by_idx;

drop trigger if exists lessons_version on curriculum.lessons;
drop function if exists curriculum.guard_lesson_version();
