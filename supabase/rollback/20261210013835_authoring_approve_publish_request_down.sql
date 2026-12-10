-- 롤백: 20261210013835_authoring_approve_publish_request — 승인 함수를 지우고 미리보기 함수를 이전 모양(본문 열 7개)으로 되돌린다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261210013835_authoring_approve_publish_request_down.sql
drop function if exists authoring.approve_publish_request(uuid, uuid, text[], text, text, text);
drop trigger if exists publish_requests_snapshot on authoring.publish_requests;
drop function if exists authoring.publish_requests_snapshot();
drop function if exists authoring.set_content_hash(uuid);
alter table authoring.publish_requests drop column if exists content_hash, drop column if exists question_ids;
drop function if exists authoring.pending_request_preview(uuid);
create function authoring.pending_request_preview(p_request_id uuid)
returns table (question_id uuid, ord int, prompt text, format text, correct_choice int, explanation text, choices jsonb)
language sql stable security definer set search_path = '' as $$
  select q.id, q.ord, q.prompt, q.format, q.correct_choice, q.explanation,
         coalesce((select jsonb_agg(jsonb_build_object('ord', c.ord, 'text', c.text, 'explanation', c.explanation) order by c.ord)
                   from catalog.choices c where c.question_id = q.id), '[]'::jsonb)
  from authoring.publish_requests r
  join catalog.questions q on q.set_id = r.set_id
  where r.id = p_request_id and r.status = 'pending' and (select access.is_admin())
  order by q.ord
$$;
revoke all on function authoring.pending_request_preview(uuid) from public, anon, authenticated;
grant execute on function authoring.pending_request_preview(uuid) to authenticated;
