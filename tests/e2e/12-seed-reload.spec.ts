import { expect, test, type Page } from "@playwright/test";
import { USER_EMAIL } from "./env";
import { QUESTION_COUNT, seed } from "./seed";
import { currentQuestionNo, login, subjectPath } from "./helpers";

/** 위쪽 위치 표시 "n / total" */
const at = (page: Page, n: number, total: number) =>
  page.getByText(`${n} / ${total}`, { exact: false }).first();
const overscrollY = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).overscrollBehaviorY);

/**
 * 답을 하나도 고르지 않고(주소가 아직 ?subject=… 일 때) 2번으로 넘긴 뒤 새로고침해도 같은 세트·같은 자리 (D-026).
 * 무작위 순서라 seed 가 주소에 없으면 다시 로드할 때 다른 문항이 뽑힌다.
 */
async function reloadKeepsSet(page: Page, subjectId: string, total: number, loggedIn: boolean) {
  await page.goto(`/quiz?subject=${subjectId}&count=all&order=random`);
  await expect(at(page, 1, total)).toBeVisible();
  if (loggedIn) {
    // 로그인은 화면이 열리자마자 세션 주소가 된다 (주소 4/4) — 새로고침은 세션으로 같은 세트를 연다
    await expect(page).toHaveURL(/\/quiz\/[0-9a-f-]{36}$/);
  } else {
    // 게스트는 hydration 뒤 주소에 seed 가 붙는다 (라우터 이동 없이)
    await expect(page).toHaveURL(/[?&]seed=\d+/);
    expect(page.url()).toMatch(/order=random/);
  }
  const url = page.url();
  const first = await currentQuestionNo(page);
  await page
    .getByRole("button", { name: "건너뛰기", exact: true })
    .last()
    .click();
  await expect(at(page, 2, total)).toBeVisible();
  const second = await currentQuestionNo(page);
  expect(await overscrollY(page)).toBe("none");

  await page.reload();
  // 같은 seed 주소 그대로이거나(seed 를 다시 붙이지 않는다), 떠나며 진행을 저장해 세션이 생겼으면 그 세션 주소
  await expect
    .poll(() => page.url() === url || /\/quiz\/[0-9a-f-]{36}$/.test(page.url()))
    .toBe(true);
  await expect(at(page, 2, total)).toBeVisible();
  expect(await currentQuestionNo(page)).toBe(second);
  await page.getByRole("button", { name: "이전", exact: true }).first().click();
  await expect(at(page, 1, total)).toBeVisible();
  expect(await currentQuestionNo(page)).toBe(first);
  expect(await overscrollY(page)).toBe("none");
}

test.describe("12. 첫 답 전 새로고침에도 같은 세트 (D-026)", () => {
  test("로그인: 무작위 순서 · 답 없이 2번 → 새로고침 → 같은 문항·같은 자리, 당겨서 새로고침 끔은 풀이 화면만", async ({
    page,
  }) => {
    const s = seed();
    const hydrationErrors: string[] = [];
    page.on("console", (m) => {
      if (/hydrat/i.test(m.text())) hydrationErrors.push(m.text());
    });
    await login(page, USER_EMAIL);
    await reloadKeepsSet(page, s.publicSubject.id, QUESTION_COUNT, true);
    expect(hydrationErrors).toEqual([]);

    // 다른 페이지에서는 당겨서 새로고침이 그대로 (클래스가 떨어진다)
    // 나가기 링크는 키워드 주소다 (주소 2/4). 옛 id 주소는 넘김이 끝난 뒤에 확인한다 — 넘기는 중 evaluate 는 실행 맥락이 사라진다
    const practice = await subjectPath("practice", s.publicSubject.id);
    await page.getByRole("link", { name: "← 나가기", exact: true }).click();
    await page.waitForURL((u) => u.pathname === practice);
    await expect.poll(() => overscrollY(page)).not.toBe("none");
    await page.goto(`/learn/practice/${s.publicSubject.id}`);
    await page.waitForURL((u) => u.pathname === practice);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await overscrollY(page)).not.toBe("none");
  });

  test("게스트: 무작위 순서 · 답 없이 2번 → 새로고침 → 같은 문항·같은 자리", async ({
    page,
  }) => {
    const s = seed();
    await reloadKeepsSet(page, s.publicSubject.id, 5, false);
  });
});
