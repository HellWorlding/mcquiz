import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { E2E_BASE_URL } from "./env";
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

  test("기본 템플릿(ConfirmationURL) 메일 링크를 쿠키 없는 새 브라우저에서 열면 새 비밀번호 폼", async ({ page, browser }) => {
    const mail = "http://127.0.0.1:54324/api/v1";
    await fetch(`${mail}/messages`, { method: "DELETE" });
    await page.goto("/login");
    await page.getByRole("button", { name: "비밀번호를 잊으셨나요?" }).click();
    const form = page.locator("form").filter({ hasText: "비밀번호 재설정" });
    await form.getByPlaceholder("이메일").fill(USER_EMAIL);
    await form.getByRole("button", { name: "재설정 링크 받기" }).click();
    await expect(form.getByText("재설정 링크를 메일로 보냈습니다", { exact: false })).toBeVisible();
    let link = "";
    await expect
      .poll(async () => {
        const list = (await (await fetch(`${mail}/messages`)).json()) as { messages: { ID: string }[] };
        if (!list.messages?.length) return "";
        const msg = (await (await fetch(`${mail}/message/${list.messages[0].ID}`)).json()) as { HTML: string };
        link = /href="([^"]+)"/.exec(msg.HTML)?.[1]?.replaceAll("&amp;", "&") ?? "";
        return link;
      })
      .toContain("/auth/v1/verify");
    const ctx = await browser.newContext({ baseURL: E2E_BASE_URL });
    const other = await ctx.newPage();
    await other.goto(link);
    await expect(other).toHaveURL(/\/account\?reset=1/);
    await expect(other.getByText("확인 중")).toHaveCount(0);
    expect(new URL(other.url()).hash).toBe("");
    await ctx.close();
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
