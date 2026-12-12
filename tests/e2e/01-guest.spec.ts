import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { correctText, seed } from "./seed";
import { choice, currentQuestionNo } from "./helpers";

const hasTrialCookie = async (context: BrowserContext) => (await context.cookies()).some((c) => c.name === "mcquiz_guest_trial");

/** 홈(학습 모드) → 공개 과목의 문제 풀기 화면 → 단원 고르고 전체 시작. 모드별 과목 목록(/learn/practice)은 조각 5 가 만든다 */
async function startFromHome(page: Page) {
  const s = seed();
  await page.goto("/");
  await expect(page.getByRole("link", { name: /문제 풀기/ })).toHaveAttribute("href", "/learn/practice");
  await page.goto(`/learn/practice/${s.publicSubject.id}`);
  await expect(page.getByRole("heading", { name: s.publicSubject.name })).toBeVisible();
  await page.getByRole("checkbox").first().check();
  await page.getByRole("button", { name: "시작", exact: true }).click();
  await page.waitForURL(/\/quiz\?/);
}

test.describe("1. 게스트 체험", () => {
  test("공개 과목만 보이고, 5문항만 나오며, 첫 답에 쿠키가 생기고, 다시 열면 잠김", async ({ page, context }) => {
    const s = seed();
    await page.goto("/");
    // 첫 화면은 학습 모드 2x2 (과목 카드 없음). 제한 과목 이름은 어디에도 없다
    await expect(page.getByRole("link", { name: /문제 풀기/ })).toBeVisible();
    await expect(page.getByText(s.restrictedSubject.name)).toHaveCount(0);

    await startFromHome(page);
    const url = new URL(page.url());
    expect(url.searchParams.get("subject")).toBe(s.publicSubject.id);
    expect(url.searchParams.get("count")).toBe("all");
    // 8문항 과목이지만 게스트는 5문항만
    // 머리: "1 / 5" (문항 번호는 머리에 없다)
    await expect(page.getByText(/^1 \/ 5$/)).toBeVisible();

    expect(await hasTrialCookie(context)).toBe(false);
    const no = await currentQuestionNo(page);
    await choice(page, new RegExp(`${correctText(no)}$`)).click();
    await expect.poll(() => hasTrialCookie(context)).toBe(true);

    // 같은 날 새 퀴즈를 다시 열면 잠김 카드 (문항 0)
    await page.goto(`/quiz?subject=${s.publicSubject.id}&count=all`);
    await expect(page.getByText("오늘의 체험 5문항을 이미 푸셨습니다", { exact: false })).toBeVisible();
    await expect(page.getByText(/^E2E 문항 \d+:/)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "로그인하고 계속 풀기" })).toHaveAttribute("href", /^\/login\?next=/);
  });

  // 체험 쿠키는 첫 답에서 라우트(/api/guest-trial)로 적는다 — 화면을 다시 조립하지 않아 5문항까지 이어 푼다 (T-081)
  test("5문항을 끝까지 풀면 체험 완료 카드와 로그인 링크", async ({ page }) => {
    test.setTimeout(40_000);
    await startFromHome(page);
    for (let i = 0; i < 5; i++) {
      const no = await currentQuestionNo(page);
      await choice(page, new RegExp(`${correctText(no)}$`)).click();
      await expect(page.getByText("정답!", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: i === 4 ? "결과 보기" : "다음", exact: true }).last().click({ timeout: 5_000 });
    }
    await expect(page.getByText("체험 5문항을 모두 풀었습니다")).toBeVisible();
    await expect(page.getByRole("link", { name: "로그인하고 계속 풀기" })).toHaveAttribute("href", /^\/login\?next=/);
  });
});
