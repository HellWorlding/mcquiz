import { expect, test } from "@playwright/test";
import { ADMIN_EMAIL, E2E_BASE_URL, USER_EMAIL } from "./env";
import { seed, serviceDb } from "./seed";
import { login, openPracticeSubjectFromHome } from "./helpers";

test.describe("4. 권한", () => {
  test("일반 사용자: /admin 은 403 화면, 제한 과목은 보이지 않음", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);

    // /admin 에는 loading.tsx 가 없어 스트리밍 전에 forbidden() 이 걸린다 → 상태 코드도 403
    const res = await page.goto("/admin");
    expect(res?.status()).toBe(403);
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "관계자만 들어갈 수 있어요" })).toBeVisible();
    // 관리 화면의 틀(관리 메뉴)도 그려지지 않는다
    await expect(page.getByRole("link", { name: "문제 업로드", exact: true })).toHaveCount(0);

    // loading.tsx 로 스트리밍이 먼저 시작돼 HTTP 상태는 200 일 수 있다 → 화면의 404 로 본다
    await page.goto(`/subjects/${s.restrictedSubject.id}`);
    await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
    await expect(page.getByText(s.restrictedSubject.name)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "시작", exact: true })).toHaveCount(0);
    // 새 주소(문제 풀기·모의고사)도 같다
    for (const mode of ["practice", "exam"]) {
      await page.goto(`/learn/${mode}/${s.restrictedSubject.id}`);
      await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
      await expect(page.getByText(s.restrictedSubject.name)).toHaveCount(0);
    }
  });

  test("권한 없는 사용자·게스트: 제한 과목만 든 대분류 주소는 404, 대분류·과목 이름이 본문에 없다", async ({ page, browser }) => {
    const s = seed();
    const cat = serviceDb().schema("catalog");
    const name = `__e2e_제한대분류_${Date.now().toString(36)}`;
    const { data: c, error } = await cat.from("categories").insert({ name }).select("id").single();
    if (error) throw new Error(error.message);
    try {
      const up = await cat.from("subjects").update({ category_id: c.id }).eq("id", s.restrictedSubject.id);
      if (up.error) throw new Error(up.error.message);
      const check = async (p: typeof page) => {
        await p.goto(`${E2E_BASE_URL}/learn/practice?cat=${c.id}`); // 새 컨텍스트는 baseURL 을 물려받지 않을 수 있어 전체 주소
        await expect(p.getByRole("heading", { name: "404" })).toBeVisible();
        const body = await p.locator("body").innerText();
        expect(body).not.toContain(name);
        expect(body).not.toContain(s.restrictedSubject.name);
      };
      await login(page, USER_EMAIL);
      await check(page);
      const guest = await browser.newContext();
      try {
        await check(await guest.newPage());
      } finally {
        await guest.close();
      }
    } finally {
      await cat.from("subjects").update({ category_id: null }).eq("id", s.restrictedSubject.id);
      await cat.from("categories").delete().eq("id", c.id);
    }
  });

  test("관리자: /admin/upload 접근 가능, 제한 과목도 보임", async ({ page }) => {
    const s = seed();
    await login(page, ADMIN_EMAIL);
    // 관리자는 목록에서 제한 과목을 보고 눌러 들어간다
    const lists = await openPracticeSubjectFromHome(page, s.restrictedSubject.name);
    expect(lists.some((text) => text.includes(s.restrictedSubject.name))).toBe(true);

    const res = await page.goto("/admin/upload");
    expect(res?.status()).toBe(200);
    await expect(page).toHaveURL(/\/admin\/upload$/);
    await expect(page.getByRole("link", { name: "문제 업로드", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "관계자만 들어갈 수 있어요" })).toHaveCount(0);
  });
});
