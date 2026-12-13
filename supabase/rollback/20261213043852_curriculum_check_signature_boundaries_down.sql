-- 20261213043852_curriculum_check_signature_boundaries 되돌리기: 옛 열쇠(선지 글을 '|' 로 이어 붙인 해시)로 되돌린다.
-- 실행 뒤 `supabase migration repair --status reverted 20261213043852`.
create or replace function curriculum.check_signature(p_prompt text, p_correct int, p_texts text[])
returns text language sql immutable set search_path = '' as $$
  select md5(lower(regexp_replace(coalesce(p_prompt, ''), '\s+', '', 'g')) || '|' || coalesce(p_correct, 0)::text || '|' ||
    coalesce((select string_agg(lower(regexp_replace(t, '\s+', '', 'g')), '|' order by o) from unnest(p_texts) with ordinality as u(t, o)), ''))
$$;
