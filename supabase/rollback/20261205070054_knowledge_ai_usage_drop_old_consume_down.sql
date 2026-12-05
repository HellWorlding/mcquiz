-- 롤백: 20261205070054_knowledge_ai_usage_drop_old_consume 를 되돌린다 — 옛 knowledge.ai_usage_consume(int) 를 20261204201008 의 정의 그대로 재생성.
-- 순서: 040703(_counted) 롤백보다 **먼저** 실행한다. 040703_down 만 먼저 돌리면 사용량을 늘리는 함수가 하나도 남지 않아 AI 챗이 전부 멈춘다.
-- 앱 롤백(Vercel 인스턴트 롤백 포함)으로 #50 이전 빌드를 되살릴 때도 이 파일을 먼저 적용해야 한다 — 그 빌드는 옛 함수를 부른다.
-- 실행: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback/20261205070054_knowledge_ai_usage_drop_old_consume_down.sql
-- 롤백 뒤 같은 버전을 다시 적용하려면 원격 이력도 되돌린다: `npx supabase migration repair --status reverted 20261205070054 --linked`(캡틴 실행)
create function knowledge.ai_usage_consume(p_limit int)
returns timestamptz language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  used int;
  stamp timestamptz;
begin
  if uid is null then
    raise exception 'ai_usage_consume: 로그인이 필요합니다' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('knowledge.ai_usage:' || uid::text, 0));
  select count(*) into used
  from knowledge.ai_usage u
  -- 창의 끝(<= now())은 두지 않는다: now() 는 트랜잭션 시작 시각이라, 잠금을 기다린 요청에게는 먼저 들어간 요청의 행이 "미래" 로 보인다
  where u.user_id = uid and u.created_at >= now() - interval '12 hours';
  if p_limit is null or used >= p_limit then
    raise exception 'ai_limit_exceeded' using errcode = 'P0001';
  end if;
  insert into knowledge.ai_usage (user_id) values (uid) returning created_at into stamp;
  return stamp;
end;
$$;
revoke all on function knowledge.ai_usage_consume(int) from public, anon, authenticated, service_role;
grant execute on function knowledge.ai_usage_consume(int) to authenticated;
