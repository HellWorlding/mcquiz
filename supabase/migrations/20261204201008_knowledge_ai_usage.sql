-- D-035 / T-083: AI 질문 한도를 "올리기만 되는 사용량 기록" 으로 센다.
-- 전에는 knowledge.chat_logs 의 본인 행 수로 셌는데, 정책 "chat_logs: own" 이 for all 이라
-- 사용자가 자기 행을 지우거나 created_at 을 바꾸면 한도가 되돌아왔다.
-- knowledge.ai_usage 는 사용자가 직접 쓸 수 없다(insert/update/delete 정책·권한 없음).
-- 한 건 늘리는 길은 security definer 함수 knowledge.ai_usage_consume() 하나뿐이고, 호출자 본인 행만 만든다.
-- chat_logs 정책은 그대로 둔다(대화 기록 = 역사).

create table knowledge.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index ai_usage_user_created_idx on knowledge.ai_usage (user_id, created_at desc);

alter table knowledge.ai_usage enable row level security;
create policy "ai_usage: read own or admin" on knowledge.ai_usage
  for select to authenticated
  using (user_id = (select auth.uid()) or (select access.is_admin()));

-- 스키마 기본 권한(grant all)을 걷어 내고 읽기만 준다. 정책이 없어도 직접 쓰기가 권한 단계에서 막힌다
revoke all on knowledge.ai_usage from anon, authenticated;
grant select on knowledge.ai_usage to authenticated;
grant all on knowledge.ai_usage to service_role;

-- 호출자 본인에게 사용 1건을 남기고 그 시각을 돌려준다. 되돌리는 함수는 없다(환불 없음)
create function knowledge.ai_usage_consume()
returns timestamptz language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  stamp timestamptz;
begin
  if uid is null then
    raise exception 'ai_usage_consume: 로그인이 필요합니다' using errcode = '42501';
  end if;
  insert into knowledge.ai_usage (user_id) values (uid) returning created_at into stamp;
  return stamp;
end;
$$;
revoke all on function knowledge.ai_usage_consume() from public, anon, authenticated, service_role;
grant execute on function knowledge.ai_usage_consume() to authenticated;

-- 이행: 한도 창(12시간) 안의 기존 기록을 옮겨 연속성을 지킨다 (답이 없는 pending 행 포함)
insert into knowledge.ai_usage (user_id, created_at)
select l.user_id, l.created_at
from knowledge.chat_logs l
where l.created_at >= now() - interval '12 hours'
  and exists (select 1 from auth.users u where u.id = l.user_id);
