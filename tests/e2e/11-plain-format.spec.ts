import { expect, test } from "@playwright/test";
import { USER_EMAIL } from "./env";
import { seed } from "./seed";
import { login } from "./helpers";

const SHOT_DIR = process.env.E2E_SHOT_DIR;

test.describe("11. 평문(format=plain) 문항과 긴 수식 (D-022)", () => {
  test("plain 문항은 풀이 화면·/chat 문항 맥락에서 글자 그대로 (em·h1·pre 없음)", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);
    await page.goto(`/quiz?subject=${s.plain.subjectId}&count=all&order=seq`);
    await expect(page.getByText("1 / 2", { exact: false })).toBeVisible();

    const card = page.locator(".card").filter({ has: page.getByRole("button", { name: /평문 정답/ }) }).first();
    const prompt = card.locator(".whitespace-pre-wrap").filter({ hasText: "평문 문항" }).first();
    await expect(prompt).toBeVisible();
    // 별표·# ·네 칸 들여쓰기가 그대로 남는다
    expect(await prompt.textContent()).toBe("평문 문항: 2*3*4 = 24 이고 a*b*c 도 곱이다.\n# 제목 아님\n\n    네 칸 들여쓴 줄");
    await expect(page.getByRole("button", { name: /평문 정답 \*별표\* 그대로/ })).toBeVisible();
    for (const tag of ["em", "h1", "pre"]) await expect(card.locator(tag)).toHaveCount(0);
    await expect(card.locator(".md")).toHaveCount(0);

    await page.goto(`/chat?subject=${s.plain.subjectId}&question=${s.plain.questionId}`);
    const ctx = page.locator(".card").filter({ hasText: "평문 문항" }).first();
    await expect(ctx).toBeVisible();
    expect(await ctx.locator(".whitespace-pre-wrap").filter({ hasText: "평문 문항" }).first().textContent()).toBe(
      "평문 문항: 2*3*4 = 24 이고 a*b*c 도 곱이다.\n# 제목 아님\n\n    네 칸 들여쓴 줄",
    );
    await expect(ctx.getByText("평문 정답 *별표* 그대로", { exact: true })).toBeVisible();
    for (const tag of ["em", "h1", "pre"]) await expect(ctx.locator(tag)).toHaveCount(0);
    await expect(ctx.locator(".md")).toHaveCount(0);
  });

  test("390px 폭에서 긴 인라인 수식이 선지 버튼 밖으로 넘치지 않는다", async ({ page }) => {
    const s = seed();
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, USER_EMAIL);
    await page.goto(`/quiz?subject=${s.plain.subjectId}&count=all&order=seq`);
    await expect(page.getByText("1 / 2", { exact: false })).toBeVisible();
    const button = page.getByRole("button", { name: /긴수식/ });
    // 하이드레이션 전에 누른 → 는 무시될 수 있어 보일 때까지 다시 누른다
    await expect(async () => {
      if (!(await button.isVisible())) await page.keyboard.press("ArrowRight");
      await expect(button).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    const katex = button.locator(".katex").first();
    await expect(katex).toBeVisible();
    if (SHOT_DIR) await button.screenshot({ path: `${SHOT_DIR}/long-math-390.png` });
    if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/long-math-390-page.png`, fullPage: true });
    const box = await button.boundingBox();
    const math = await katex.boundingBox();
    if (!box || !math) throw new Error("상자 없음");
    expect(math.x + math.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
    // 페이지 자체가 가로로 넘치지 않는다
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // 글 안 수식은 inline-block + 폭 상한 (넘치면 그 자리에서 가로 스크롤)
    const st = await katex.evaluate((el) => { const cs = getComputedStyle(el); return { display: cs.display, overflowX: cs.overflowX, sw: el.scrollWidth, cw: el.clientWidth }; });
    expect(st.display).toBe("inline-block");
    expect(st.overflowX).toBe("auto");
    expect(st.sw).toBeGreaterThan(st.cw);
  });
});
