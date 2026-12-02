-- 모의고사 전용 과목: 켜면 과목 화면에 회차(세트)만 보이고 일반 퀴즈(과목·단원·세트·묶음 범위)는 서버가 거부한다.
-- 기존 RLS 정책은 그대로 (열 추가만).
alter table catalog.subjects add column exam_only boolean not null default false;

comment on column catalog.subjects.exam_only is '모의고사 전용 과목. true 면 일반 퀴즈로 풀 수 없고 회차(세트)로만 응시한다';
