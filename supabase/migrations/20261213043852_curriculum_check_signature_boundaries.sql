-- 확인 문항 비교 열쇠가 선지 경계를 보존하게 한다. 옛 열쇠는 선지 글을 '|' 로 이어 붙인 문자열을 해시해서
-- ["A|B","C","D","E"] 와 ["A","B|C","D","E"] 가 같은 열쇠가 되었고, 재반입이 바뀐 선지를 "그대로(keep)" 로 보고 새 본문을 저장하지 않았다.
-- 새 열쇠: 정규화한 질문·정답 번호·순서 있는 선지 글 배열을 jsonb 로 구조화한 뒤 해시한다 (따옴표·구분자는 jsonb 가 이스케이프한다).
-- 열쇠는 저장하지 않고 재반입 때 양쪽을 같은 함수로 계산하므로 기존 데이터를 옮길 필요가 없다. 롤백: supabase/rollback/20261213043852_curriculum_check_signature_boundaries_down.sql
create or replace function curriculum.check_signature(p_prompt text, p_correct int, p_texts text[])
returns text language sql immutable set search_path = '' as $$
  select md5(jsonb_build_array(
    lower(regexp_replace(coalesce(p_prompt, ''), '\s+', '', 'g')),
    coalesce(p_correct, 0),
    coalesce((select jsonb_agg(lower(regexp_replace(coalesce(t, ''), '\s+', '', 'g')) order by o) from unnest(p_texts) with ordinality as u(t, o)), '[]'::jsonb)
  )::text)
$$;
