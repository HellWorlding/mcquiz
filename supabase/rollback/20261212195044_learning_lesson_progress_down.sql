-- 20261212195044_learning_lesson_progress 되돌리기 (학습 모드 9/19).
-- 실행: psql -f 또는 supabase 대시보드 SQL. 그 뒤 `supabase migration repair --status reverted <접두어>`.
-- 순서: 이 표를 읽거나 함수를 부르는 조각(10·14·15)의 롤백이 있으면 그것들보다 나중에 실행한다. 진도 기록은 사라진다.
drop function if exists learning.finish_check_round(uuid);
drop function if exists learning.record_lesson_page(uuid, int, int);
drop function if exists learning.lesson_subject_for_caller(uuid);
drop table if exists learning.lesson_progress;
