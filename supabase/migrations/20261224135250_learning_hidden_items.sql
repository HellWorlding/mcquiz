-- 개인 숨기기 (D-053): 사용자가 자기 화면에서 대분류·과목·단원을 숨긴다.
-- 대상에 외래 키를 두지 않는다(대상이 지워져도 무해, 읽을 때 무시). 본인 행만 읽고 쓰고 지운다(수정 없음).
create table learning.hidden_items (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('category', 'subject', 'unit')),
  target_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, kind, target_id)
);

alter table learning.hidden_items enable row level security;

create policy "hidden_items: select own" on learning.hidden_items for select to authenticated using (user_id = (select auth.uid()));
create policy "hidden_items: insert own" on learning.hidden_items for insert to authenticated with check (user_id = (select auth.uid()));
create policy "hidden_items: delete own" on learning.hidden_items for delete to authenticated using (user_id = (select auth.uid()));
