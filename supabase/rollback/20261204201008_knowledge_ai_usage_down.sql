-- 롤백: 20261204201008_knowledge_ai_usage 를 되돌린다 — knowledge.ai_usage 표와 ai_usage_consume 함수 삭제.
-- 앱 코드도 함께 되돌려야 한다(한도를 다시 chat_logs 행 수로 세는 버전). 사용량 기록은 사라진다(chat_logs 는 그대로).
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261204201008_knowledge_ai_usage_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261204201008 --linked`(캡틴 실행)
drop function if exists knowledge.ai_usage_consume(int);
drop table if exists knowledge.ai_usage;
