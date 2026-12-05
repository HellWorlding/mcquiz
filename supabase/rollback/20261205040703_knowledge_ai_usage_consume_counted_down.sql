-- 롤백: 20261205040703_knowledge_ai_usage_consume_counted 를 되돌린다 — 새 함수 ai_usage_consume_counted 삭제.
-- 옛 함수 ai_usage_consume(int) 는 20261205070054 에서 지워졌다. 그 뒤라면 **20261205070054_…_down.sql 을 먼저** 실행해 옛 함수를 되살린 다음 이 파일을 돌린다(아니면 늘리는 함수가 하나도 없게 된다).
-- 앱 코드도 함께 되돌려야 한다(consume 이 ai_usage_consume 을 부르던 버전). 사용량 행은 그대로 남는다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261205040703_knowledge_ai_usage_consume_counted_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261205040703 --linked`(캡틴 실행)
drop function if exists knowledge.ai_usage_consume_counted(int);
