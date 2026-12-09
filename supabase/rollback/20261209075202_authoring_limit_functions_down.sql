-- 이 마이그레이션이 추가한 제약도 되돌린다 (재적용 가능하게)
alter table authoring.settings drop constraint if exists settings_caps_not_nan;

drop function if exists authoring.finish_job(uuid, uuid, text, text);
drop function if exists authoring.record_cost(uuid, uuid, text, int, int, text, int, int, numeric, numeric);
drop function if exists authoring.start_job(uuid, uuid);
drop function if exists authoring.admit_job(uuid, text, text, jsonb, text, text, text, numeric, numeric, uuid);
