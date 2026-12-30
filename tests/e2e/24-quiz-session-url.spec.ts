import { expect, test } from "@playwright/test";
import { USER_EMAIL } from "./env";
import { correctText, QUESTION_COUNT, seed, serviceDb } from "./seed";
import { choice, expectQuestion, login, subjectPath, trackPosts } from "./helpers";

const SESSION_URL = /\/quiz\/[0-9a-f-]{36}$/;
const sessions = () => serviceDb().schema("learning").from("quiz_sessions");

/** 시험 사용자의 세션 id 집합 (열기 전후 차이로 새로 생긴 세션을 센다 — 시계 비교 없이) */
async function sessionIdsOf(userId: string): Promise<Set<string>> {
  const r = await sessions().select("id").eq("user_id", userId);
  expect(r.error).toBeNull();
  return new Set((r.data ?? []).map((x) => x.id));
}
async function userIdOf(email: string): Promise<string> {
  const r = await serviceDb().schema("access").from("profiles").select("id").eq("email", email).single();
  expect(r.error).toBeNull();
  return r.data!.id;
}
/** 지금 주소의 세션 id. 세션 주소가 아니면 여기서 바로 실패한다 (undefined 로 DB 를 묻지 않게) */
function sessionIdOfPage(url: string): string {
  const m = new URL(url).pathname.match(/^\/quiz\/([0-9a-f-]{36})$/);
  expect(m, `세션 주소가 아님: ${url}`).not.toBeNull();
  return m![1];
}
const added = (before: Set<string>, after: Set<string>) => [...after].filter((id) => !before.has(id));

test.describe("24. 풀이 세션 주소 /quiz/<uuid> (주소 4/4)", () => {
  test("로그인: 열자마자 세션 주소 · 새로고침해도 같은 자리 · 답 0개 세션은 이어서 풀기에 없고 답하면 나온다 · 아닌 모양은 404", async ({ page }) => {
    const s = seed();
    const settle = trackPosts(page);
    await login(page, USER_EMAIL);

    const userId = await userIdOf(USER_EMAIL);
    const before = await sessionIdsOf(userId);

    // 답을 고르기 전에 주소가 세션 주소가 된다 (문항 id·조립 조건이 주소에 남지 않는다)
    await page.goto(`/quiz?subject=${s.publicSubject.id}&count=all&order=seq`);
    await expectQuestion(page, 1, QUESTION_COUNT);
    await expect(page).toHaveURL(SESSION_URL);
    await settle();
    // 액션이 끝난 뒤에도 세션 주소가 남는다 (라우터가 조립 주소로 되돌리지 않는다)
    await page.waitForTimeout(500);
    const sessionId = sessionIdOfPage(page.url());
    // 세션은 하나만 생긴다 (마운트가 두 번 돌아도)
    const fresh = await sessions().select("id, answers, finished").eq("id", sessionId).single();
    expect(fresh.error).toBeNull();
    expect(fresh.data).toMatchObject({ answers: {}, finished: false });
    expect(added(before, await sessionIdsOf(userId))).toEqual([sessionId]);

    try {
      // 새로고침: 같은 세션 주소·같은 문항
      await page.reload();
      await expect(page).toHaveURL(new RegExp(`/quiz/${sessionId}$`));
      await expectQuestion(page, 1, QUESTION_COUNT);

      // 답 0개 세션은 과목 화면의 이어서 풀기 목록에 없다
      const practice = await subjectPath("practice", s.publicSubject.id);
      await page.goto(practice);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator(`a[href="/quiz/${sessionId}"]`)).toHaveCount(0);

      // 세션 주소로 돌아가 하나 답하면 목록에 나온다
      await page.goto(`/quiz/${sessionId}`);
      await expectQuestion(page, 1, QUESTION_COUNT);
      await choice(page, new RegExp(`${correctText(1)}$`)).click();
      await expect(page.getByText("정답!", { exact: true })).toBeVisible();
      await settle();
      await expect(page).toHaveURL(new RegExp(`/quiz/${sessionId}$`));
      await page.goto(practice);
      await expect(page.locator(`a[href="/quiz/${sessionId}"]`)).toBeVisible();

      // uuid 모양이 아닌 세션 주소는 진짜 404
      const bad = await page.request.get("/quiz/not-a-session", { maxRedirects: 0 });
      expect(bad.status()).toBe(404);
    } finally {
      await sessions().delete().eq("id", sessionId);
    }
  });

  test("로그인: 세션 만들기 응답이 늦는 사이에 답해도 세션은 하나이고 그 세션에 답이 저장된다", async ({ page }) => {
    const s = seed();
    const settle = trackPosts(page);
    await login(page, USER_EMAIL);
    const userId = await userIdOf(USER_EMAIL);
    const before = await sessionIdsOf(userId);

    // 세션 만들기 서버 액션(인자에 questionIds 가 있고 sessionId 가 없는 첫 POST)만 2초 늦춘다
    let delayed = false;
    await page.route(/\/quiz(\?|$)/, async (route) => {
      const req = route.request();
      const body = req.method() === "POST" ? (req.postData() ?? "") : "";
      if (!delayed && req.headers()["next-action"] && body.includes("questionIds") && !body.includes("sessionId")) {
        delayed = true;
        await new Promise((r) => setTimeout(r, 2000));
      }
      await route.continue();
    });

    await page.goto(`/quiz?subject=${s.publicSubject.id}&count=all&order=seq`);
    await expectQuestion(page, 1, QUESTION_COUNT);
    await expect.poll(() => delayed).toBe(true);
    // 세션이 아직 없을 때 답한다
    expect(page.url()).not.toMatch(SESSION_URL);
    await choice(page, new RegExp(`${correctText(1)}$`)).click();
    await expect(page.getByText("정답!", { exact: true })).toBeVisible();
    await settle();
    await expect(page).toHaveURL(SESSION_URL);
    await page.waitForTimeout(500);
    const sessionId = sessionIdOfPage(page.url());
    try {
      expect(added(before, await sessionIdsOf(userId))).toEqual([sessionId]);
      const row = await sessions().select("answers").eq("id", sessionId).single();
      expect(row.error).toBeNull();
      const answers = Object.values((row.data?.answers ?? {}) as Record<string, { selectedOrds?: number[] }>);
      expect(answers.some((a) => (a.selectedOrds ?? []).length > 0)).toBe(true);
    } finally {
      await page.unroute(/\/quiz(\?|$)/);
      await sessions().delete().eq("id", sessionId);
    }
  });
});
