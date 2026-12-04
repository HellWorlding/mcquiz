import { expect, test, type Locator, type Page } from "@playwright/test";
import { USER_EMAIL } from "./env";
import { seed } from "./seed";
import { login } from "./helpers";

/**
 * 13. 좁은 폰(390px) 에서 짧은 라벨이 꺾이지 않는지 (T-048 UI 점검 후속).
 * - 상단 메뉴 각 항목, 풀이 머리 줄(← · n/N·타이머 · → 또는 결과 보기) 의 글자는 한 줄이고 머리 줄은 버튼 한 줄 높이
 * - 마크다운 표의 긴 칸이 단어 하나씩 세로로 쌓이지 않는다 (셀 높이 120px 이하)
 * - 페이지 가로 넘침 없음 (넘치는 것은 표·코드 같은 스크롤 상자 안에서만)
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

/** 요소 글자가 차지한 높이 ≤ line-height × 1.2 이면 한 줄 */
async function lineInfo(el: Locator) {
  return el.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const h = range.getBoundingClientRect().height;
    const cs = getComputedStyle(node);
    const lh = cs.lineHeight === "normal" ? parseFloat(cs.fontSize) * 1.5 : parseFloat(cs.lineHeight);
    return { text: (node.textContent ?? "").trim(), h, lh, oneLine: h <= lh * 1.2 };
  });
}

async function expectOneLine(el: Locator) {
  const info = await lineInfo(el);
  expect(info.oneLine, `한 줄이어야 함: "${info.text}" 높이 ${info.h} / 줄 높이 ${info.lh}`).toBe(true);
}

async function expectNoPageOverflow(page: Page) {
  const o = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(o.scroll, "페이지 가로 넘침").toBeLessThanOrEqual(o.client);
}

/** 풀이 머리 줄: 큰 ← (이전) 버튼의 부모 줄. 나가기는 아래 동작 줄 밑으로 옮겼다 (T-078) */
const topBar = (page: Page) => page.getByRole("button", { name: "이전", exact: true }).first().locator("..");

test.describe("13. 390px 줄바꿈·넘침 (T-048)", () => {
  test("상단 메뉴 항목이 한 줄이고 페이지가 가로로 넘치지 않는다", async ({ page }) => {
    await login(page, USER_EMAIL);
    await page.goto("/");
    const items = page.locator("header nav").locator("a, button");
    const n = await items.count();
    expect(n).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < n; i++) await expectOneLine(items.nth(i));
    await expectNoPageOverflow(page);
  });

  test("풀이 상단 바 요소가 한 줄이고, 마크다운 표 칸이 비정상으로 높지 않다", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);
    await page.goto(`/quiz?subject=${s.markdown.subjectId}&count=all&order=seq`);
    await expect(page.getByText("1 / 2", { exact: false }).first()).toBeVisible();

    const bar = topBar(page);
    await expect(bar.locator(":scope > *")).toHaveCount(3);
    // 글자를 담은 요소: ← · (n / N, 타이머 칩) · → 또는 결과 보기
    const parts = bar.locator(":scope > button, :scope > span > *");
    await expect(parts).toHaveCount(4);
    const checkAll = async () => {
      for (let i = 0; i < 4; i++) await expectOneLine(parts.nth(i));
    };
    await checkAll();
    // 타이머 칩 "⏱ 0:00 · 전체 0:00"
    await expect(bar.locator(":scope > span > button")).toContainText("전체");
    // 세 요소가 같은 줄에 있다 (바 높이가 큰 버튼 한 줄 높이 정도: 아래 이전·다음과 같은 48~50px, 꺾이면 90px 이상)
    const barBox = await bar.boundingBox();
    expect(barBox?.height ?? 999).toBeLessThanOrEqual(56);

    // 표: 긴 칸이 단어 하나씩 쌓이지 않는다
    const cells = page.locator(".md-table").first().locator("th, td");
    await expect(cells.first()).toBeVisible();
    const heights = await cells.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(Math.max(...heights), `표 칸 높이 ${heights.join(",")}`).toBeLessThanOrEqual(120);
    await expectNoPageOverflow(page);

    // 마지막 문항: 위쪽 → 가 "결과 보기" 로 바뀐 뒤에도 한 줄
    await bar.getByRole("button", { name: "건너뛰기", exact: true }).click();
    await expect(page.getByText("2 / 2", { exact: false }).first()).toBeVisible();
    await expect(bar.getByRole("button", { name: "결과 보기", exact: true })).toBeVisible();
    await checkAll();
    const barBox2 = await bar.boundingBox();
    expect(barBox2?.height ?? 999).toBeLessThanOrEqual(56);
    await expectNoPageOverflow(page);
  });
});
