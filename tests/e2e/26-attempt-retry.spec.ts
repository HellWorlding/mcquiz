import { expect, test } from "@playwright/test";
import { USER_EMAIL } from "./env";
import { QUESTION_COUNT, seed, serviceDb, wrongText } from "./seed";
import { choice, expectQuestion, login, next, trackPosts } from "./helpers";

const SYNC_ERROR = /앱이 방금 새 버전으로 바뀌어/;
const attempts = () => serviceDb().schema("learning").from("attempts");

async function userIdOf(email: string): Promise<string> {
  const r = await serviceDb().schema("access").from("profiles").select("id").eq("email", email).single();
  expect(r.error).toBeNull();
  return r.data!.id;
}
async function attemptIds(userId: string, questionId: string): Promise<Set<string>> {
  const r = await attempts().select("id").eq("user_id", userId).eq("question_id", questionId);
  expect(r.error).toBeNull();
  return new Set((r.data ?? []).map((x) => x.id));
}

test.describe("26. 답 기록이 실패해도 다시 보낸다 (2026-12-29 사건)", () => {
  test("첫 답 기록 요청이 끊긴 뒤 헷갈림 → 다음: 그 문항의 채점 기록은 하나이고 고른 선지·헷갈림이 들어 있다", async ({ page }) => {
    const s = seed();
    const settle = trackPosts(page);
    await login(page, USER_EMAIL);
    const userId = await userIdOf(USER_EMAIL);
    const q1 = s.questions[0].id;
    const before = await attemptIds(userId, q1);

    await page.goto(`/quiz?subject=${s.publicSubject.id}&count=all&order=seq`);
    await expectQuestion(page, 1, QUESTION_COUNT);
    await settle();

    // 답 기록 서버 액션(인자에 questionId 하나가 있는 POST — 진행 저장은 questionIds)의 첫 요청만 끊는다
    let cut = false;
    await page.route(/\/quiz(\/|\?|$)/, async (route) => {
      const req = route.request();
      const body = req.method() === "POST" ? (req.postData() ?? "") : "";
      if (!cut && req.headers()["next-action"] && body.includes('"questionId":')) {
        cut = true;
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    try {
      await choice(page, new RegExp(`${wrongText(1)}$`)).click();
      await expect(page.getByText("오답", { exact: true })).toBeVisible();
      await expect.poll(() => cut).toBe(true);
      await expect(page.getByText(SYNC_ERROR)).toBeVisible();

      // 기록이 없는 채로 헷갈림: 고른 선지를 빼고 새 기록을 남기지 않는다. 보내지 못한 기록을 다시 보내고 안내를 내린다
      await page.getByRole("button", { name: "헷갈림 체크", exact: true }).click();
      await expect(page.getByRole("button", { name: "✓ 헷갈림", exact: true })).toBeVisible();
      await settle();
      await expect(page.getByText(SYNC_ERROR)).toHaveCount(0);
      await next(page, false);
      await expectQuestion(page, 2, QUESTION_COUNT);
      await settle();

      const after = await attemptIds(userId, q1);
      const added = [...after].filter((id) => !before.has(id));
      expect(added).toHaveLength(1);
      const row = await attempts().select("is_correct, confused, attempt_choices(ord)").eq("id", added[0]).single();
      expect(row.error).toBeNull();
      expect(row.data).toMatchObject({ is_correct: false, confused: true, attempt_choices: [{ ord: 2 }] });
    } finally {
      await page.unroute(/\/quiz(\/|\?|$)/);
      const now = await attemptIds(userId, q1);
      const mine = [...now].filter((id) => !before.has(id));
      if (mine.length > 0) await attempts().delete().in("id", mine);
      const sid = new URL(page.url()).pathname.match(/^\/quiz\/([0-9a-f-]{36})$/)?.[1];
      if (sid) await serviceDb().schema("learning").from("quiz_sessions").delete().eq("id", sid);
    }
  });

  test("이어 풀기로 되살린 답에서 헷갈림: 채점 기록을 겹쳐 남기지 않고 예전처럼 헷갈림만 기록한다", async ({ page }) => {
    const s = seed();
    const settle = trackPosts(page);
    await login(page, USER_EMAIL);
    const userId = await userIdOf(USER_EMAIL);
    const q1 = s.questions[0].id;
    const before = await attemptIds(userId, q1);

    await page.goto(`/quiz?subject=${s.publicSubject.id}&count=all&order=seq`);
    await expectQuestion(page, 1, QUESTION_COUNT);
    await settle();
    try {
      await choice(page, new RegExp(`${wrongText(1)}$`)).click();
      await expect(page.getByText("오답", { exact: true })).toBeVisible();
      await settle();
      // 탭 스냅샷을 지우고 새로고침 → 서버 세션에서 답을 되살린다 (attemptId 없음, 이 화면이 보낸 기록 아님)
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await expectQuestion(page, 1, QUESTION_COUNT);
      await expect(page.getByText("오답", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "헷갈림 체크", exact: true }).click();
      await expect(page.getByRole("button", { name: "✓ 헷갈림", exact: true })).toBeVisible();
      await settle();

      const added = [...(await attemptIds(userId, q1))].filter((id) => !before.has(id));
      expect(added).toHaveLength(2);
      const rows = await attempts().select("is_correct, confused, attempt_choices(ord)").in("id", added);
      expect(rows.error).toBeNull();
      const graded = (rows.data ?? []).filter((r) => r.attempt_choices.length > 0);
      expect(graded).toEqual([{ is_correct: false, confused: false, attempt_choices: [{ ord: 2 }] }]);
      expect((rows.data ?? []).filter((r) => r.attempt_choices.length === 0)).toEqual([{ is_correct: null, confused: true, attempt_choices: [] }]);
    } finally {
      const mine = [...(await attemptIds(userId, q1))].filter((id) => !before.has(id));
      if (mine.length > 0) await attempts().delete().in("id", mine);
      const sid = new URL(page.url()).pathname.match(/^\/quiz\/([0-9a-f-]{36})$/)?.[1];
      if (sid) await serviceDb().schema("learning").from("quiz_sessions").delete().eq("id", sid);
    }
  });

  test("답 기록 응답 전에 새로고침(탭 스냅샷 유지) 뒤 헷갈림: 고른 선지로 채점 기록을 또 남기지 않는다", async ({ page }) => {
    const s = seed();
    const settle = trackPosts(page);
    await login(page, USER_EMAIL);
    const userId = await userIdOf(USER_EMAIL);
    const q1 = s.questions[0].id;
    const before = await attemptIds(userId, q1);

    await page.goto(`/quiz?subject=${s.publicSubject.id}&count=all&order=seq`);
    await expectQuestion(page, 1, QUESTION_COUNT);
    await settle();
    // 첫 답 기록 요청을 붙잡아 두고(응답 전) 새로고침한다. 붙잡힌 요청은 서버에 갈 수도, 안 갈 수도 있다
    let held = false;
    await page.route(/\/quiz(\/|\?|$)/, async (route) => {
      const req = route.request();
      const body = req.method() === "POST" ? (req.postData() ?? "") : "";
      if (!held && req.headers()["next-action"] && body.includes('"questionId":')) {
        held = true;
        await new Promise((r) => setTimeout(r, 3000));
      }
      await route.continue().catch(() => undefined);
    });
    try {
      await choice(page, new RegExp(`${wrongText(1)}$`)).click();
      await expect(page.getByText("오답", { exact: true })).toBeVisible();
      await expect.poll(() => held).toBe(true);
      await page.reload();
      await expectQuestion(page, 1, QUESTION_COUNT);
      await expect(page.getByText("오답", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "헷갈림 체크", exact: true }).click();
      await expect(page.getByRole("button", { name: "✓ 헷갈림", exact: true })).toBeVisible();
      await page.waitForTimeout(3500);
      await settle();

      const added = [...(await attemptIds(userId, q1))].filter((id) => !before.has(id));
      const rows = await attempts().select("is_correct, confused, attempt_choices(ord)").in("id", added);
      expect(rows.error).toBeNull();
      // 채점 기록은 붙잡힌 요청이 들어갔을 때만 하나, 헷갈림은 선지 없는 기록 하나
      expect((rows.data ?? []).filter((r) => r.attempt_choices.length > 0).length).toBeLessThanOrEqual(1);
      expect((rows.data ?? []).filter((r) => r.attempt_choices.length === 0)).toEqual([{ is_correct: null, confused: true, attempt_choices: [] }]);
    } finally {
      await page.unroute(/\/quiz(\/|\?|$)/);
      const mine = [...(await attemptIds(userId, q1))].filter((id) => !before.has(id));
      if (mine.length > 0) await attempts().delete().in("id", mine);
      const sid = new URL(page.url()).pathname.match(/^\/quiz\/([0-9a-f-]{36})$/)?.[1];
      if (sid) await serviceDb().schema("learning").from("quiz_sessions").delete().eq("id", sid);
    }
  });
});
