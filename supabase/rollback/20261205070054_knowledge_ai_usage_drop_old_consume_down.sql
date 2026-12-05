-- 롤백: 옛 knowledge.ai_usage_consume(int) 를 20261204201008 의 정의 그대로 되살린다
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
