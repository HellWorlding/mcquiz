drop function if exists authoring.finish_job(uuid, text, text);
drop function if exists authoring.record_cost(uuid, text, int, int, text, int, int, numeric, numeric);
drop function if exists authoring.start_job(uuid);
drop function if exists authoring.admit_job(text, text, jsonb, text, text, text, numeric, numeric, uuid);
