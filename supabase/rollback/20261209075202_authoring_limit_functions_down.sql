-- 롤백: 20261209075202_authoring_limit_functions (사용자 생성 한도·원장 함수 4개 + settings NaN 제약)
-- 실행 순서: 이 파일 → 성공 확인 → 원격 이력 되돌리기 `npx supabase migration repair --status reverted 20261209075202 --linked`(캡틴 실행). 이력을 되돌리지 않으면 재배포 때 이 버전이 건너뛰어져 함수·제약이 복원되지 않는다.
-- 앞선 롤백 순서 제약 없음(#58 표는 그대로 둔다).
-- 이 마이그레이션이 추가한 제약도 되돌린다 (재적용 가능하게)
alter table authoring.settings drop constraint if exists settings_caps_not_nan;

drop function if exists authoring.finish_job(uuid, uuid, text, text);
drop function if exists authoring.record_cost(uuid, uuid, text, int, int, text, int, int, numeric, numeric);
drop function if exists authoring.start_job(uuid, uuid);
drop function if exists authoring.admit_job(uuid, text, text, jsonb, text, text, text, numeric, numeric, uuid);
