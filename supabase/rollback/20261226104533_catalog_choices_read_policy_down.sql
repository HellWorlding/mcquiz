-- 되돌리기(수동 실행): 선지 읽기 정책을 exists 모양 이전(question_id in (...))으로 되돌린다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261226104533_catalog_choices_read_policy_down.sql
-- 그다음: npx supabase migration repair --status reverted 20261226104533
-- 앱 코드는 바뀌지 않았으므로 순서 제약이 없다. 잃는 것도 없다(행·열 변화 없음, 보이는 범위도 같다). 속도만 예전으로 돌아간다.
-- 아래 정의는 20261129100000_ddd_schemas.sql(choices: read, choices: anon read public)·
-- 20261209051655_catalog_personal_subject.sql(choices: admin write) 의 것을 그대로 옮긴 것이다.
begin;
set local lock_timeout = '5s';

alter policy "choices: read" on catalog.choices
  using (question_id in (select q.id from catalog.questions q));

alter policy "choices: anon read public" on catalog.choices
  using (question_id in (select q.id from catalog.questions q join catalog.subjects s on s.id = q.subject_id where s.visibility = 'public'));

alter policy "choices: admin write" on catalog.choices
  using (question_id in (select q.id from catalog.questions q where q.subject_id in (select access.admin_manageable_subject_ids())))
  with check (question_id in (select q.id from catalog.questions q where q.subject_id in (select access.admin_manageable_subject_ids())));

commit;
