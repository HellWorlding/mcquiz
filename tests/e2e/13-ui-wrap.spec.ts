import { expect, test, type Locator, type Page } from "@playwright/test";
import { USER_EMAIL } from "./env";
import { seed } from "./seed";
import { login } from "./helpers";

/**
 * 13. 좁은 폰(390px, 머리 줄은 360px 도) 에서 짧은 라벨이 꺾이지 않는지 (T-048 UI 점검 후속).
 * - 상단 메뉴(폰 위 줄) 각 항목, 풀이 머리 줄(← · n/N·타이머 · → 또는 결과 보기) 의 글자는 한 줄
 * - 머리 줄의 두 버튼·가운데 정보는 글자가 상자 밖으로 넘치지 않고(scrollWidth ≤ clientWidth), 버튼 폭은 44px 이상 (T-078)
 * - 아래 다음(건너뛰기) 버튼으로 넘기면 화면 맨 위로 (T-078)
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

/**
 * 머리 줄 세 칸(←, 가운데 정보, →)의 넘침·폭 검사.
 * longTimer 면 타이머 칩 글자를 가장 긴 꼴("10분+ · 전체 1:23:45")로 바꾼 직후 같은 작업 안에서 잰다 (React 가 다음 초에 되돌린다)
 */
async function expectBarFits(bar: Locator, opts: { longTimer?: boolean } = {}) {
  const boxes = await bar.evaluate((node, longTimer) => {
    if (longTimer) {
      const chip = node.querySelector(":scope > span > button");
      const walker = document.createTreeWalker(chip ?? node, NodeFilter.SHOW_TEXT);
      const times: Text[] = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/^\d+:\d\d$/.test((n.nodeValue ?? "").trim())) times.push(n as Text);
      if (times.length !== 2) throw new Error(`타이머 글자 노드 ${times.length}개`);
      times[0].nodeValue = "10분+";
      times[1].nodeValue = "1:23:45";
    }
    return Array.from(node.children).map((el) => {
      // 가운데 정렬 버튼은 왼쪽으로 넘친 만큼이 scrollWidth 에 안 잡히므로 글자 폭을 직접 재서 안쪽 폭(패딩 뺀 값)과 비교한다
      const range = document.createRange();
      range.selectNodeContents(el);
      const cs = getComputedStyle(el);
      return {
        text: (el.textContent ?? "").trim(),
        sw: el.scrollWidth,
        cw: el.clientWidth,
        w: el.getBoundingClientRect().width,
        ink: range.getBoundingClientRect().width,
        inner: el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      };
    });
  }, !!opts.longTimer);
  expect(boxes).toHaveLength(3);
  for (const b of boxes) expect(b.sw, `넘침: "${b.text}" scrollWidth ${b.sw} > clientWidth ${b.cw}`).toBeLessThanOrEqual(b.cw);
  for (const b of [boxes[0], boxes[2]]) {
    expect(b.w, `버튼 폭: "${b.text}" ${b.w}`).toBeGreaterThanOrEqual(44);
    expect(b.ink, `버튼 글자가 안쪽 폭을 넘음: "${b.text}" ${b.ink} > ${b.inner}`).toBeLessThanOrEqual(b.inner + 0.5);
  }
}

/**
 * 폰 위 줄 (2026-12-30): MCQuiz · 저장함 · 메모 · 계정 · 언어 · [메뉴]. 칸은 아이콘 위·글자 아래라 글자(span)가 한 줄인지 본다.
 * 줄 자체가 넘치지 않고(scrollWidth ≤ clientWidth), 누르는 칸은 44×44 이상
 */
async function checkPhoneNav(page: Page) {
  const bar = page.locator("header nav").filter({ visible: true });
  await expect(bar).toHaveCount(1);
  const items = bar.locator(":scope > a, :scope > form > button, :scope > button");
  await expect(items).toHaveCount(5);
  for (let i = 0; i < 5; i++) {
    const item = items.nth(i);
    await expectOneLine(item.locator("span"));
    const b = await item.boundingBox();
    expect(b && Math.min(b.width, b.height), `누르는 칸 44px: ${await item.textContent()}`).toBeGreaterThanOrEqual(44);
  }
  for (const row of [bar, page.locator("header > div")]) {
    const o = await row.evaluate((n) => ({ sw: n.scrollWidth, cw: n.clientWidth }));
    expect(o.sw, "머리 줄 넘침").toBeLessThanOrEqual(o.cw);
  }
  await expectNoPageOverflow(page);
}

/** 풀이 컴포넌트가 붙인 나가기 확인 표시 (<html data-leave-guard>) */
const leaveGuard = (page: Page) => page.evaluate(() => document.documentElement.dataset.leaveGuard);

/** 폰 [메뉴] 열기. hydration 전 누름은 아무 일도 없으므로 시트가 보일 때까지 다시 누른다 */
async function openMenu(page: Page) {
  const menu = page.locator("header").getByRole("button", { name: "메뉴", exact: true });
  const sheet = page.getByRole("dialog", { name: "메뉴" });
  await expect(async () => {
    if (!(await sheet.isVisible())) await menu.click();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  return { menu, sheet };
}

/** 풀이 화면 머리 줄: 첫 문항 → 마지막 문항("결과 보기") 까지 한 줄·넘침 없음 */
async function checkQuizHeader(page: Page) {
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
    await expectBarFits(bar);
  };
  await checkAll();
  // 타이머 칩 "⏱ 0:00 · 전체 0:00"
  await expect(bar.locator(":scope > span > button")).toContainText("전체");
  await expectNoPageOverflow(page);

  // 마지막 문항: 위쪽 → 가 "결과 보기" 로 바뀐 뒤에도 한 줄, 가장 긴 타이머여도 버튼 밖으로 글자가 안 나간다
  await bar.getByRole("button", { name: "건너뛰기", exact: true }).click();
  await expect(page.getByText("2 / 2", { exact: false }).first()).toBeVisible();
  await expect(bar.getByRole("button", { name: "결과 보기", exact: true })).toBeVisible();
  await checkAll();
  await expectBarFits(bar, { longTimer: true });
  await expectNoPageOverflow(page);
}

test.describe("13. 390px 줄바꿈·넘침 (T-048)", () => {
  test("상단 메뉴 항목이 한 줄이고 페이지가 가로로 넘치지 않는다", async ({ page }) => {
    await login(page, USER_EMAIL);
    await page.goto("/");
    await checkPhoneNav(page);
  });

  test("폰 [메뉴] 는 모든 항목을 담은 시트를 열고, Esc 로 닫으면 메뉴 버튼으로 돌아온다", async ({ page }) => {
    await login(page, USER_EMAIL);
    await page.goto("/");
    const { menu, sheet } = await openMenu(page);
    for (const name of ["과목", "저장함", "메모", "게시판", "계정"]) await expect(sheet.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "로그아웃", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(menu).toBeFocused();
  });

  test("시트를 연 채 이동(뒤로·로그아웃)하면 시트가 닫힌다", async ({ page }) => {
    await login(page, USER_EMAIL);
    await page.goto("/");
    let { sheet } = await openMenu(page);
    await sheet.getByRole("link", { name: "저장함", exact: true }).click();
    await expect(page).toHaveURL(/\/saved$/);
    await expect(sheet).toBeHidden();
    ({ sheet } = await openMenu(page));
    await page.goBack();
    await expect(page).toHaveURL((u) => u.pathname === "/");
    await expect(sheet).toBeHidden();
    ({ sheet } = await openMenu(page));
    await sheet.getByRole("button", { name: "로그아웃", exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // 스크롤 잠금도 풀린다
    await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe("");
  });

  test("풀던 중 MCQuiz 를 누르면 홈으로 갈지 먼저 묻는다", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);
    await page.goto(`/quiz?subject=${s.markdown.subjectId}&count=all&order=seq`);
    await expect(page.getByText("1 / 2", { exact: false }).first()).toBeVisible();
    // 풀이 화면이 붙은(=hydration 끝난) 뒤에 누른다
    await expect.poll(() => leaveGuard(page)).toBe("quiz");
    const logo = page.locator("header").getByRole("link", { name: "MCQuiz", exact: true });
    await logo.click();
    const ask = page.getByRole("alertdialog", { name: "홈 화면으로 가시겠습니까?" });
    await expect(ask).toBeVisible();
    await expect(ask.getByRole("button", { name: "계속 풀기", exact: true })).toBeFocused();
    await expect(ask).toContainText("이미 저장된 답은 기록에 남아요.");
    await ask.getByRole("button", { name: "계속 풀기", exact: true }).click();
    await expect(ask).toBeHidden();
    await expect(page).toHaveURL(/\/quiz/);
    await logo.click();
    await ask.getByRole("link", { name: "홈으로", exact: true }).click();
    await expect(page).toHaveURL((u) => u.pathname === "/");
  });

  test("퀴즈를 끝낸 결과 화면에서는 MCQuiz 가 묻지 않고 홈으로 간다", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);
    await page.goto(`/quiz?subject=${s.markdown.subjectId}&count=all&order=seq`);
    await expect.poll(() => leaveGuard(page)).toBe("quiz");
    const bar = topBar(page);
    await bar.getByRole("button", { name: "건너뛰기", exact: true }).click();
    await bar.getByRole("button", { name: "결과 보기", exact: true }).click();
    await expect.poll(() => leaveGuard(page)).toBeUndefined();
    await page.locator("header").getByRole("link", { name: "MCQuiz", exact: true }).click();
    await expect(page).toHaveURL((u) => u.pathname === "/");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });

  test("풀이 머리 줄 요소가 한 줄이고 넘치지 않는다", async ({ page }) => {
    await checkQuizHeader(page);
  });

  test("마크다운 표 칸이 비정상으로 높지 않다", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);
    await page.goto(`/quiz?subject=${s.markdown.subjectId}&count=all&order=seq`);
    // 표: 긴 칸이 단어 하나씩 쌓이지 않는다
    const cells = page.locator(".md-table").first().locator("th, td");
    await expect(cells.first()).toBeVisible();
    const heights = await cells.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
    expect(Math.max(...heights), `표 칸 높이 ${heights.join(",")}`).toBeLessThanOrEqual(120);
    await expectNoPageOverflow(page);
  });

  test("아래 다음(건너뛰기) 버튼으로 넘기면 화면 맨 위로 (T-078)", async ({ page }) => {
    const s = seed();
    await login(page, USER_EMAIL);
    await page.goto(`/quiz?subject=${s.markdown.subjectId}&count=all&order=seq`);
    await expect(page.getByText("1 / 2", { exact: false }).first()).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    // 아래 동작 줄의 버튼 (위쪽 → 는 aria-label 이 같으므로 마지막 것)
    await page.getByRole("button", { name: "건너뛰기", exact: true }).last().click();
    await expect(page.getByText("2 / 2", { exact: false }).first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test.describe("13. 360px 머리 줄 (T-078)", () => {
  test.use({ viewport: { width: 360, height: 780 } });

  test("풀이 머리 줄 요소가 한 줄이고 넘치지 않는다 (가장 긴 타이머·결과 보기 포함)", async ({ page }) => {
    await checkQuizHeader(page);
  });

  test("폰 위 줄(저장함·메모·계정·언어·메뉴)이 잘리지 않고 칸마다 44px 이상", async ({ page }) => {
    await login(page, USER_EMAIL);
    await page.goto("/");
    await checkPhoneNav(page);
  });
});
