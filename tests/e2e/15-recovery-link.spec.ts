import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { E2E_PORT, E2E_SERVICE_KEY, E2E_SUPABASE_URL, USER_EMAIL } from "./env";

test.describe("15. 재설정 링크는 어느 브라우저에서 열어도 된다", () => {
  test("token_hash 링크를 로그인 없는 새 브라우저에서 열면 새 비밀번호 폼", async ({ page }) => {
    const admin = createClient(E2E_SUPABASE_URL, E2E_SERVICE_KEY, { auth: { persistSession: false } });
    const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email: USER_EMAIL });
    expect(error).toBeNull();
    const hash = data?.properties?.hashed_token;
    expect(hash).toBeTruthy();
    // 메일 템플릿이 만드는 링크와 같은 모양. page 는 요청한 브라우저가 아니다(쿠키 없음).
    // dev 서버가 리다이렉트 주소를 localhost 로 만들므로 같은 호스트로 연다(쿠키 도메인 일치)
    await page.goto(`http://localhost:${E2E_PORT}/auth/confirm?token_hash=${hash}&type=recovery&next=%2Faccount%3Freset%3D1`);
    await expect(page).toHaveURL(/\/account\?reset=1/);
  });

  test("가입 확인 링크를 새 브라우저에서 열면 /", async ({ page }) => {
    const admin = createClient(E2E_SUPABASE_URL, E2E_SERVICE_KEY, { auth: { persistSession: false } });
    const email = `__e2e_signup_${Date.now()}@example.com`;
    const { data, error } = await admin.auth.admin.generateLink({ type: "signup", email, password: "e2e-password-123" });
    expect(error).toBeNull();
    try {
      await page.goto(`http://localhost:${E2E_PORT}/auth/confirm?token_hash=${data?.properties?.hashed_token}&type=signup&redirect_to=${encodeURIComponent(`http://localhost:${E2E_PORT}/auth/confirm?next=/`)}`);
      await expect(page).toHaveURL(`http://localhost:${E2E_PORT}/`);
    } finally {
      if (data?.user?.id) await admin.auth.admin.deleteUser(data.user.id);
    }
  });

  test("잘못된 토큰이면 로그인 화면에 안내", async ({ page }) => {
    await page.goto("/auth/confirm?token_hash=bad&type=recovery");
    await expect(page).toHaveURL(/\/login\?error=link/);
    await expect(page.getByText("링크가 만료됐거나")).toBeVisible();
  });
});
