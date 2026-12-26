-- 선지(choices) 읽기 정책을 "그 문항 하나가 보이는지" 기본 키로 확인하는 모양으로 바꾼다 (성능 점검 2026-12-26 1-4).
--
-- 전: question_id in (select q.id from catalog.questions q)
--     → 선지 몇 줄을 읽어도 문항 표 전체(권한 포함)와 레슨 표 전체를 훑어 해시를 만든다. 문항 20개+선지 embed 조회가 한가할 때 35.6ms, 바쁠 때 557ms.
-- 후: exists (select 1 from catalog.questions q where q.id = choices.question_id)
--     → 선지 한 줄마다 questions_pkey 로 그 문항 하나만 찾는다. 같은 embed 조회가 4~5ms. (선지 여러 줄을 평평하게 읽는 조회는 여전히 해시를 쓴다)
--
-- 보이는 범위는 그대로다. 하위 질의 안의 catalog.questions 에는 지금처럼 문항 표의 RLS 가 그대로 붙는다
-- (읽기: 읽을 수 있는 과목 + 보통 문항 / 보이는 레슨의 확인 문항 / 레슨에서 떨어진 확인 문항은 편집자,
--  관리자 쓰기: 관리 가능 과목, anon: 공개 과목의 보통 문항). 그래서 "선지가 보인다 ⇔ 그 문항이 보인다" 가 전과 같다.
-- 과목 함수들은 문항 표 정책 안에서 (select fn()) 모양이라 쿼리당 한 번만 계산된다.
--
-- 관리자 쓰기 정책(for all)은 읽기에도 OR 로 끼어들어 같은 전체 훑기를 했고, 반입(apply_import) 때 선지 행마다 돌았다.
-- 같은 뜻의 exists 모양으로 바꾼다. 열·인덱스는 더하지 않는다(타입 재생성 없음).
--
-- alter policy 는 catalog.choices 에 배타 잠금을 잡는다. 운영 중 적용이라 긴 선지 읽기 뒤에서 기다리며
-- 다른 선지 읽기를 모두 줄 세우지 않도록 잠금 대기를 5초로 끊는다(넘으면 배포가 실패하고 다시 돌리면 된다).

set local lock_timeout = '5s';

alter policy "choices: read" on catalog.choices
  using (exists (select 1 from catalog.questions q where q.id = choices.question_id));

alter policy "choices: anon read public" on catalog.choices
  using (exists (
    select 1 from catalog.questions q join catalog.subjects s on s.id = q.subject_id
    where q.id = choices.question_id and s.visibility = 'public'
  ));

alter policy "choices: admin write" on catalog.choices
  using (exists (
    select 1 from catalog.questions q
    where q.id = choices.question_id and q.subject_id in (select access.admin_manageable_subject_ids())
  ))
  with check (exists (
    select 1 from catalog.questions q
    where q.id = choices.question_id and q.subject_id in (select access.admin_manageable_subject_ids())
  ));
