-- 롤백: 20261212153218_curriculum_lessons — curriculum 스키마(트랙·레슨·요약 표와 함수)를 지우고, 읽기 모델 둘을 20261212150702 의 정의로 되돌린다.
-- 레슨·요약·트랙 데이터가 모두 사라진다.
-- 순서: curriculum 에 기대는 뒤 마이그레이션(조각 8~11: 개념 확인 문항의 lesson_id, lesson_progress, 그림 버킷 등)의 롤백을 먼저 실행한다.
--       20261212150702_catalog_categories_down.sql 보다 먼저 실행한다(그 롤백은 아래에서 되살린 함수를 지운다).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261212153218_curriculum_lessons_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261212153218 --linked`(캡틴 실행)
-- supabase/config.toml [api] schemas 와 원격 PostgREST 노출 목록에서도 curriculum 을 뺀다.

-- 1. 읽기 모델이 curriculum 표를 읽으므로 먼저 옛 정의(practice·exam 만)로 되돌린다
create or replace function catalog.mode_overview()
returns table (
  mode text, category_id uuid, category_name text, category_sort int,
  subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count int
)
language sql stable security invoker set search_path = '' as $$
  with qn as (select q.subject_id, count(*)::int as n from catalog.questions q group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs group by qs.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n
  from catalog.subjects s
  left join catalog.subjects b on b.id = s.base_subject_id
  left join catalog.categories c on c.id = coalesce(s.category_id, b.category_id)
  left join qn on qn.subject_id = s.id
  left join sn on sn.subject_id = s.id
  cross join lateral (values
    ('practice', coalesce(qn.n, 0), not s.exam_only),
    ('exam', coalesce(sn.n, 0), coalesce(sn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$$;

create or replace function catalog.guest_mode_overview()
returns table (
  mode text, category_id uuid, category_name text, category_sort int,
  subject_id uuid, subject_name text, short_name text, visibility text, exam_only boolean, content_count int
)
language sql stable security definer set search_path = '' as $$
  with pub as (select s.* from catalog.subjects s where s.visibility = 'public'),
       qn as (select q.subject_id, count(*)::int as n from catalog.questions q where q.subject_id in (select id from pub) group by q.subject_id),
       sn as (select qs.subject_id, count(*)::int as n from catalog.question_sets qs where qs.subject_id in (select id from pub) group by qs.subject_id)
  select m.mode, c.id, c.name, c.sort, s.id, s.name, s.short_name, s.visibility, s.exam_only, m.n
  from pub s
  left join catalog.categories c on c.id = s.category_id
  left join qn on qn.subject_id = s.id
  left join sn on sn.subject_id = s.id
  cross join lateral (values
    ('practice', coalesce(qn.n, 0), not s.exam_only),
    ('exam', coalesce(sn.n, 0), coalesce(sn.n, 0) > 0)
  ) as m(mode, n, shown)
  where m.shown
  order by m.mode, c.sort nulls last, c.name nulls last, s.created_at, s.id
$$;

-- 2. 표(정책·트리거는 표와 함께 지워진다) → 함수 → 스키마. 레슨·요약이 트랙을 가리키므로 트랙을 마지막에
drop table if exists curriculum.summaries;
drop table if exists curriculum.lessons;
drop table if exists curriculum.tracks;
drop function if exists curriculum.guard_content_row();
drop function if exists curriculum.guard_lesson_author();
drop function if exists curriculum.enforce_track_limit();
drop function if exists curriculum.editable_subject_ids();
drop schema if exists curriculum;
