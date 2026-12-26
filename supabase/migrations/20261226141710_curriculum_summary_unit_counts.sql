-- 키워드 요약 목차(지도)에 강별 키워드 수·★ 수 (2026-12-26 결정: 열을 더하지 않고 DB 함수로 센다).
-- 되돌리기: supabase/rollback/20261226141710_curriculum_summary_unit_counts_down.sql
--
-- curriculum.summary_unit_counts(과목): 요약 행마다 (unit_id, track_id, status, keywords, starred). 본문(body)은 보내지 않는다.
-- 목차 화면이 예전에 읽던 본문 없는 목록(unit_id, track_id, status)에 두 수를 더한 것 — 요청은 그대로 한 번.
--
-- 권한: SECURITY INVOKER. 표의 RLS("summaries: read published or editor")가 그대로 붙는다 →
--   읽을 수 있는 과목만, 학습자는 게시(published) 행만, 편집자(관리 과목 관리자·개인 과목 주인)는 초안도. 제한 과목 비회원은 0행.
--   anon 은 curriculum.summaries 표 권한이 없으므로 실행도 주지 않는다(게스트는 curriculum.guest_summaries 의 본문으로 서버가 센다).
--
-- 세는 규칙은 앱의 readSummaryBody(src/contexts/curriculum/domain/summary.ts) 와 같다:
--   키워드 = body.keywords 배열 + body.units 배열 중 unit_path 가 비어 있는 칸(그 행 단원에 붙는 칸)의 keywords 배열,
--            그중 객체이고 term 이 공백 아닌 글자를 가진 것만.
--   ★     = 그 키워드 중 star 가 true 이거나 level 이 2 인 것.
--   unit_path 가 있는 칸(다른 단원을 가리킬 수 있다)은 세지 않는다. 과목 단위 행(unit_id null)의 단원 칸은 앱이 그 행 본문으로 센다.
--   배열이 아닌 값·모르는 모양은 조용히 0 으로 센다(예외 없음).

set local lock_timeout = '5s';

create function curriculum.summary_unit_counts(p_subject uuid)
returns table (unit_id uuid, track_id uuid, status text, keywords int, starred int)
language sql stable security invoker set search_path = '' as $$
  select y.unit_id, y.track_id, y.status, c.keywords, c.starred
  from curriculum.summaries y
  cross join lateral (
    select count(*)::int as keywords,
           (count(*) filter (where k.value -> 'star' = 'true'::jsonb or k.value -> 'level' = '2'::jsonb))::int as starred
    from (
      select e.value
      from jsonb_array_elements(case when jsonb_typeof(y.body -> 'keywords') = 'array' then y.body -> 'keywords' else '[]'::jsonb end) e
      union all
      select e.value
      from jsonb_array_elements(case when jsonb_typeof(y.body -> 'units') = 'array' then y.body -> 'units' else '[]'::jsonb end) p
      cross join lateral jsonb_array_elements(case when jsonb_typeof(p.value -> 'keywords') = 'array' then p.value -> 'keywords' else '[]'::jsonb end) e
      where jsonb_typeof(p.value) = 'object'
        and not (case jsonb_typeof(p.value -> 'unit_path')
          -- "가 > 나" 문자열: 공백·구분자(> ›)만 있으면 빈 경로
          when 'string' then (p.value ->> 'unit_path') ~ '[^[:space:]>›]'
          when 'array' then exists (
            select 1 from jsonb_array_elements(p.value -> 'unit_path') s
            where jsonb_typeof(s.value) = 'string' and (s.value #>> '{}') ~ '[^[:space:]]'
          )
          else false
        end)
    ) k
    where jsonb_typeof(k.value) = 'object'
      and jsonb_typeof(k.value -> 'term') = 'string'
      and (k.value ->> 'term') ~ '[^[:space:]]'
  ) c
  where y.subject_id = p_subject
  order by y.created_at, y.id
$$;

comment on function curriculum.summary_unit_counts(uuid) is
  '키워드 요약 목차 읽기 모델: 요약 행마다 단원·트랙·상태와 키워드 수·★ 수(본문 없음). SECURITY INVOKER — 표의 RLS 가 보이는 행을 정한다. '
  '세는 규칙은 앱 readSummaryBody 와 같다(body.keywords + 경로 없는 body.units 칸, term 있는 객체만, ★ = star true 또는 level 2).';

revoke all on function curriculum.summary_unit_counts(uuid) from public, anon;
grant execute on function curriculum.summary_unit_counts(uuid) to authenticated, service_role;
