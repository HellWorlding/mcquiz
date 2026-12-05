-- T-089 (확장→전환의 전환 단계): 옛 knowledge.ai_usage_consume(int) 를 지운다.
-- 앱은 2026-12-05 #50 배포부터 ai_usage_consume_counted(int) 만 부른다(T-085). 옛 함수는 배포 창 동안 옛 화면을 위해 남겨 둔 것.
drop function if exists knowledge.ai_usage_consume(int);
