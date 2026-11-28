import { expect, test, type Page } from "@playwright/test";
import { USER_EMAIL } from "./env";
import { seed } from "./seed";
import { login, trackPosts } from "./helpers";

/** 풀이 카드 (질문문·선지가 든 첫 카드) */
const quizCard = (page: Page) => page.locator(".card").filter({ has: page.getByRole("button", { name: /굵게/ }) }).first();
/** 정답 선지 버튼 (본문 "**굵게** 정답 $$x_1$$") */
const correctButton = (page: Page) => page.getByRole("button", { name: /굵게/ });

test.describe("10. 문항 마크다운 렌더링 (D-022)", () => {
  test("표(구분선 없음)·수식·코드가 그려지고 <요구사항>·$200 은 글자로 남으며, 단축키·클릭으로 답한다", async ({ page }) => {
    const s = seed();
    const settle = trackPosts(page);
    const hydrationErrors: string[] = [];
    page.on("console", (m) => {
      if (/hydrat|cannot be a descendant|cannot contain a nested/i.test(m.text())) hydrationErrors.push(m.text());
    });
    await login(page, USER_EMAIL);
    await page.goto(`/quiz?subject=${s.markdown.subjectId}&count=all&order=seq`);
    await expect(page.getByText("1 / 2", { exact: false })).toBeVisible();

    const card = quizCard(page);
    // 구분선 없는 파이프 표 → table
    const table = card.locator(".md table");
    await expect(table).toBeVisible();
    await expect(table.locator("th")).toHaveText(["열A", "열B"]);
    await expect(table.locator("tbody tr")).toHaveCount(2);
    // $$a^2$$ (질문문) 와 $$x_1$$ (선지) → KaTeX
    await expect(card.locator(".katex").first()).toBeVisible();
    await expect(correctButton(page).locator(".katex")).toHaveCount(1);
    // sql 코드 울타리: 고정폭 블록 + 언어 라벨
    await expect(card.locator("pre code")).toHaveText("SELECT name FROM t WHERE id = 1;");
    await expect(card.locator(".md-code-lang")).toHaveText("sql");
    // 구문 색 (언어가 붙은 블록만, 지연 로드 뒤)
    await expect(card.locator("pre code.hljs .hljs-keyword").first()).toHaveText("SELECT");
    // HTML 처럼 보이는 글자와 단일 $ 금액은 그대로
    await expect(card.getByText("<요구사항>", { exact: false })).toBeVisible();
    await expect(card.getByText("$200", { exact: false })).toBeVisible();
    // 선지 안의 **굵게**
    await expect(correctButton(page).locator("strong")).toHaveText("굵게");

    // 단축키: 정답 선지에 붙은 번호(선지는 섞인다)를 눌러 답한다
    const no = (await correctButton(page).locator("span").first().textContent())?.trim();
    expect(no).toMatch(/^[1-4]$/);
    await page.keyboard.press(no as string);
    await expect(page.getByText("정답!", { exact: true })).toBeVisible();
    // 해설도 마크다운
    await expect(page.getByText("해설", { exact: true }).locator("..").locator("strong")).toHaveText("강조");
    await settle();

    // → 로 다음 문항. 소프트 줄바꿈은 <br>
    await page.keyboard.press("ArrowRight");
    await expect(page.getByText("2 / 2", { exact: false })).toBeVisible();
    const md2 = page.locator(".md").filter({ hasText: "마크다운 문항 2" });
    await expect(md2.locator("p br")).toHaveCount(1);
    // python 코드 블록: 언어 라벨·구문 색 토큰·들여쓰기 보존·15px 이상·줄바꿈 없음
    const py = md2.locator(".md-code");
    await expect(py.locator(".md-code-lang")).toHaveText("python");
    await expect(py.locator("code.hljs .hljs-keyword").first()).toHaveText("def");
    await expect(py.locator("code.hljs .hljs-comment")).toHaveText("# 합");
    expect(await py.locator("pre code").textContent()).toBe("def add(a, b):\n    return a + b  # 합");
    const style = await py.locator("pre").evaluate((el) => {
      const cs = getComputedStyle(el);
      return { size: parseFloat(cs.fontSize), lh: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize), ws: cs.whiteSpace, bg: getComputedStyle(el.parentElement as Element).backgroundColor };
    });
    expect(style.size).toBeGreaterThanOrEqual(15);
    expect(style.lh).toBeCloseTo(1.6, 1);
    expect(style.ws).toBe("pre");
    expect(style.bg).not.toBe("rgba(0, 0, 0, 0)");
    // 클릭: 선지 안의 굵은 글자를 눌러도 선지 버튼이 눌린다
    await correctButton(page).locator("strong").click();
    await expect(page.getByText("정답!", { exact: true })).toBeVisible();
    await settle();

    expect(hydrationErrors).toEqual([]);
  });
});
