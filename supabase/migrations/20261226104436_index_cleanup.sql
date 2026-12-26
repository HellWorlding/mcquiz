-- 인덱스 정리 (성능 점검 2026-12-26, 4장 · 2026-12-26 결정 "빠진 외래키 인덱스 추가, 안 쓰는 인덱스 제거, 쓰기 비용도 함께 잰다").
--   1) 외래 키 열에 인덱스가 없어 부모 행을 지우거나 바꿀 때 자식 표 전체를 훑던 곳 5개에 btree 인덱스를 더한다.
--      쓰기 비용(운영 통계, 2026-11-19 부터): 갱신 대부분이 HOT 가 아니라 행을 바꿀 때마다 새 인덱스에도 한 번씩 더 쓴다.
--      · catalog.questions(unit_id)    — 단원 삭제(on delete set null)·단원 기준 일괄 갱신. (subject_id, unit_id) 는 단원이 앞이 아니라 못 쓴다.
--                                         쓰기: 반입·덮어쓰기 때 한 번 더(문항 갱신 6,240회 중 HOT 1,047회).
--      · knowledge.chunks(unit_id)     — 단원 삭제(on delete set null, 운영 155회)·과목 삭제 연쇄 때 조각 1만 1천 행 전체 훑기를 없앤다.
--                                         쓰기: 임베딩 저장마다 uuid btree 한 번 더(조각 갱신 49,597회 중 HOT 922회 — 임베딩 열이
--                                         HNSW 에 들어 있어 HOT 가 안 된다). HNSW 갱신 비용에 견주면 작다.
--      · learning.attempts(question_id) — 문항 삭제(on delete cascade). (user_id, question_id) 는 사용자가 앞이라 못 쓴다.
--                                         쓰기: 풀이 저장마다 한 번 늘고 아래 2) 로 한 번 줄어 인덱스 쓰기 수는 그대로다.
--      · learning.marks(question_id)    — 문항 삭제(on delete cascade). 기본 키 (user_id, question_id, kind) 는 못 쓴다. 564행.
--      · learning.notes(question_id)    — 문항 삭제(on delete cascade). 기본 키 (user_id, question_id) 는 못 쓴다. 414행.
--   2) 겹치는 인덱스 하나를 뺀다: learning.attempts_user_idx (user_id, question_id, created_at desc, 368 kB).
--      같은 앞부분의 attempts_user_question_idx (user_id, question_id, 320 kB) 를 남긴다. 점검 문서 4-3 은 세 칸짜리를 남기라고
--      했지만, 플래너가 두 칸짜리를 2만 3천여 회, 세 칸짜리를 2회 골랐고, 세 칸짜리의 created_at 정렬에 기대는 질의가 없다
--      (question_stats·unit_attempt_counts·finish_check_round 는 묶음 안이나 조인 뒤에 정렬, attempt.repo 는 여러 문항을 in 으로 읽는다).
--      두 칸짜리가 더 작아 쓰기도 가볍다. "사용자·문항 하나의 마지막 풀이" 질의가 생기면 세 칸짜리로 바꾼다.
-- 하지 않는 것:
--   · knowledge.sources_tsv_idx 는 남긴다. catalog.classify_unit(문항 반입 때 단원 자동 배정, 원문에 단원 표시가 없는 문항마다 1회)이
--     knowledge.sources.tsv @@ 조건을 이 인덱스로 찾는다. 점검 때 사용 0회는 그 기간 반입 문항이 대부분 단원 표시를 갖고 있었기 때문이다.
--   · knowledge.chunks 의 벡터(HNSW) 인덱스는 별도 결정이라 건드리지 않는다.
--   · 2천 행 이하 표의 외래 키(catalog.units.parent_id, knowledge.sources.unit_id, catalog.collection_items.question_id,
--     community.reports.question_id, knowledge.chat_logs.question_id, learning.quiz_sessions.subject_id,
--     learning.exam_sittings.subject_id, catalog.question_sets.created_by 등)는 점검 4-1 에 따라 보류한다(체감 없음).
-- 잠금: 이 파일은 트랜잭션 안에서 돈다 → create index concurrently 를 쓰지 않는다. 인덱스를 만드는 다섯 표에 SHARE 잠금(쓰기 막힘)이,
--   마지막 drop index 로 learning.attempts 에 ACCESS EXCLUSIVE 잠금(읽기도 막힘)이 걸려 커밋까지 유지된다.
--   표가 작아(가장 큰 것 2만여 행) 보통 1초 안쪽이다. 잠금을 5초 넘게 기다리면 실패하고 배포가 멈춘다 → 사용자가 적은 시간에 병합한다.
-- 롤백: supabase/rollback/20261226104436_index_cleanup_down.sql

set local lock_timeout = '5s';

create index if not exists questions_unit_idx on catalog.questions (unit_id);
create index if not exists source_chunks_unit_idx on knowledge.chunks (unit_id);
create index if not exists attempts_question_idx on learning.attempts (question_id);
create index if not exists question_marks_question_idx on learning.marks (question_id);
create index if not exists question_notes_question_idx on learning.notes (question_id);

drop index if exists learning.attempts_user_idx;
