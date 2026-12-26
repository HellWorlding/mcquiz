import { createServerClient } from "@supabase/ssr";
import { describe, expect, it } from "vitest";
import { authCookieName } from "../domain/auth-session";

/**
 * authCookieName 은 @supabase/ssr(supabase-js)의 세션 쿠키 이름 규칙을 흉내 낸다.
 * 라이브러리가 규칙을 바꾸면 proxy 의 미리 불러오기 판정이 어긋나므로, 라이브러리를 올릴 때 여기서 바로 깨지게 한다.
 */
describe("authCookieName 과 @supabase/ssr 의 storageKey", () => {
  for (const url of ["https://abcdefghijklmnop.supabase.co", "http://127.0.0.1:54321"]) {
    it(`같은 이름을 쓴다 (${url})`, () => {
      const client = createServerClient(url, "anon-key", { cookies: { getAll: () => [], setAll: () => {} } });
      const storageKey = (client.auth as unknown as { storageKey: string }).storageKey;
      expect(storageKey).toBe(authCookieName(url));
    });
  }
});
