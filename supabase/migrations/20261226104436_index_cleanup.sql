-- 인덱스 정리 (성능 점검 2026-12-26, 4장 · 2026-12-26 결정 "빠진 외래키 인덱스 추가, 안 쓰는 인덱스 제거, 쓰기 비용도 함께 잰다").
--   1) 외래 키 열에 인덱스가 없어 부모 행을 지우거나 바꿀 때 자식 표 전체를 훑던 곳 5개에 btree 인덱스를 더한다.
--      · catalog.questions(unit_id)    — 단원 삭제(on delete set null)·단원 기준 일괄 갱신. (subject_id, unit_id) 는 단원이 앞이 아니라 못 쓴다
--      · knowledge.chunks(unit_id)     — 단원 삭제(on delete set null)
--      · learning.attempts(question_id) — 문항 삭제(on delete cascade). (user_id, question_id) 는 사용자가 앞이라 못 쓴다
--      · learning.marks(question_id)    — 문항 삭제(on delete cascade). 기본 키 (user_id, question_id, kind) 는 못 쓴다
--      · learning.notes(question_id)    — 문항 삭제(on delete cascade). 기본 키 (user_id, question_id) 는 못 쓴다
--   2) 겹치는 인덱스 하나를 뺀다: learning.attempts_user_idx (user_id, question_id, created_at desc).
--      같은 앞부분의 attempts_user_question_idx (user_id, question_id) 가 실제 계획에 쓰이고(운영 2만 3천여 회), 이것은 2회뿐이다.
--      풀이 기록을 created_at 순서로 읽는 곳은 모두 사용자·문항 묶음 안에서 정렬·집계하므로 2칸 인덱스로 충분하다.
-- 하지 않는 것:
--   · knowledge.sources_tsv_idx 는 남긴다. 운영 통계상 0회지만 catalog.classify_unit(문항 반입 때 단원 자동 배정, 문항마다 1회)이
--     knowledge.sources.tsv @@ 조건을 이 인덱스로 찾는다. 인덱스 없이 같은 질의를 재면 58ms → 624ms(가장 큰 과목, 낱말 6개)로 느려진다.
--   · knowledge.chunks 의 벡터(HNSW) 인덱스는 별도 결정이라 건드리지 않는다.
-- 이 파일은 트랜잭션 안에서 돈다 → create index concurrently 를 쓰지 않는다. 표가 작아(가장 큰 것 2만여 행) 잠금은 수백 ms 안쪽이다.
-- 롤백: supabase/rollback/20261226104436_index_cleanup_down.sql

set local lock_timeout = '5s';

create index if not exists questions_unit_idx on catalog.questions (unit_id);
create index if not exists source_chunks_unit_idx on knowledge.chunks (unit_id);
create index if not exists attempts_question_idx on learning.attempts (question_id);
create index if not exists question_marks_question_idx on learning.marks (question_id);
create index if not exists question_notes_question_idx on learning.notes (question_id);

drop index if exists learning.attempts_user_idx;
