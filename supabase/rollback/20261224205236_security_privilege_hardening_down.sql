-- 되돌리기: 20261224205236_security_privilege_hardening. 수동 실행용.
-- 실행: psql "$DB_URL" -f supabase/rollback/20261224205236_security_privilege_hardening_down.sql
-- 그다음 기록 정리: npx supabase migration repair --status reverted 20261224205236 (원격이면 --linked)
-- 순서: 다른 롤백과 독립. 이 마이그레이션보다 뒤의 것을 먼저 되돌린다.
begin;

-- 20. 트리거 함수의 authenticated 실행 권한을 되살린다(이전 상태: postgres·authenticated·service_role 만, anon·public 없음)
grant execute on function access.handle_new_user() to authenticated;

-- 18·19. 주석만 지운다(권한·정의는 바꾸지 않았다)
comment on view community.posts_view is null;
comment on function catalog.guest_mode_overview() is null;
comment on function curriculum.guest_summaries(uuid) is null;

-- 4. learning.hidden_items: 깨끗이 적용한 DB 에는 원래 anon 표 권한이 없었다(learning 기본 권한은 authenticated·service_role 만).
--    그래서 되살릴 권한이 없다. 운영에서 적용 전 점검 쿼리로 anon 권한이 있었다고 확인됐다면 그 권한만 다시 준다.

commit;
