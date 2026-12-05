-- T-085: 사용량 1회를 남기면서 창(12시간) 안의 사용 횟수(방금 것 포함)를 함께 돌려준다.
-- 앱은 이 값으로 응답의 남은 횟수를 만든다(준비 시점 값 +1 이 아니라 원장 기준 → 동시 요청에도 화면과 서버가 맞는다).
-- 확장→전환: 반환형이 달라 기존 ai_usage_consume(int) 는 create or replace 로 바꿀 수 없다(drop 하면 배포 창 동안 옛 앱이 깨진다).
-- 그래서 새 함수를 나란히 두고, 옛 함수는 그대로 둔다(새 앱이 올라간 뒤 다음 마이그레이션에서 지운다).
-- 규칙·잠금·오류는 ai_usage_consume 과 같다: 사용자별 advisory lock → 창 안 셈 → 한도면 'ai_limit_exceeded'(P0001, ai-usage.repo.ts 가 판별) → insert.
-- 반환: {"at": timestamptz, "used": int}
create function knowledge.ai_usage_consume_counted(p_limit int)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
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
  -- 창의 끝(<= now())은 두지 않는다 (ai_usage_consume 과 같은 이유: 잠금을 기다린 요청에게 앞 행이 "미래" 로 보인다)
  where u.user_id = uid and u.created_at >= now() - interval '12 hours';
  if p_limit is null or used >= p_limit then
    raise exception 'ai_limit_exceeded' using errcode = 'P0001';
  end if;
  insert into knowledge.ai_usage (user_id) values (uid) returning created_at into stamp;
  -- 잠금 안에서 셌으므로 방금 남긴 1건을 더하면 insert 뒤 창 안 사용 횟수와 같다
  return jsonb_build_object('at', stamp, 'used', used + 1);
end;
$$;
revoke all on function knowledge.ai_usage_consume_counted(int) from public, anon, authenticated, service_role;
grant execute on function knowledge.ai_usage_consume_counted(int) to authenticated;
