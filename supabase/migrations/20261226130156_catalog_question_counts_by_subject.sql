-- 과목별 문항 수를 한 번에 센다 (성능 점검 2026-12-26: MCP list_subjects).
--
-- 전: list_subjects 가 과목마다 catalog.question_counts_by_unit(p_subject) 를 한 번씩 불렀다
--     → 과목 58개면 RPC 58개가 동시에 나가 1.3~5.2초, 그동안 사이트도 함께 느려졌다.
-- 후: 이 함수 한 번. 운영 실측(공개 과목만 보이는 로그인 사용자, 한가할 때) 문항 2만 행을 한 번 훑어 25ms.
--
-- 보이는 범위는 question_counts_by_unit 과 같다: 정의자 권한이 아니므로(SECURITY INVOKER)
-- catalog.questions 의 RLS(읽을 수 있는 과목 + 보통 문항 …)가 그대로 붙고, 보통 문항(kind = 'normal')만 센다.
-- 과목마다 단원별 수를 더한 값과 과목별 수는 같다(단원 없는 문항도 포함).
-- 문항이 하나도 없는 과목은 행이 없다(호출하는 쪽이 0 으로 읽는다).
-- 표·열·인덱스는 바꾸지 않는다. 함수 하나를 더할 뿐이라 잠금도 없다.

create function catalog.question_counts_by_subject()
returns table (subject_id uuid, n bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select q.subject_id, count(*) from catalog.questions q where q.kind = 'normal' group by q.subject_id
$$;

comment on function catalog.question_counts_by_subject() is
  '과목별 보통 문항 수 (MCP list_subjects). SECURITY INVOKER: 문항 표의 RLS 로 읽을 수 있는 과목만 나온다. anon 실행 권한 없음.';

-- 로그인 사용자(MCP 토큰 클라이언트)와 service role 만. 비로그인(anon)은 쓰지 않는다
revoke execute on function catalog.question_counts_by_subject() from public, anon;
grant execute on function catalog.question_counts_by_subject() to authenticated, service_role;
