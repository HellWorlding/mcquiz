import { expect, test } from "@playwright/test";
import { PREFIX, USER_EMAIL } from "./env";
import { seed, serviceDb } from "./seed";
import { login, subjectPath } from "./helpers";

const UNIT = "회독 단원";
const N = 5;
const SOLVED = 3;
const promptOf = (i: number) => `회독 진행 문항 ${i}: 지어낸 질문`;

/**
 * 단원 줄의 회독 진행 (풀이 기록 기준): 5문항 중 3문항만 채점 풀이가 있으면 세션 없이도
 * "1회독 중 3/5 · 남은 2문항" 과 "남은 문항 풀기" 가 보이고, 누르면 남은 2문항만 풀린다 (주소에 문항 id 없음).
 */
test.describe("25. 단원 줄 회독 진행·남은 문항 풀기", () => {
  test("일부만 푼 단원: 진행 줄 → 남은 문항만 퀴즈, 360px 넘침 없음·44px 버튼, 1280px 막대", async ({ page }) => {
    const s = seed();
    const db = serviceDb().schema("catalog");
    const must = <T,>(r: { data: T; error: unknown }): NonNullable<T> => {
      if (r.error || r.data == null) throw r.error ?? new Error("시드 실패");
      return r.data as NonNullable<T>;
    };
    const subject = must(await db.from("subjects").insert({ name: `${PREFIX}회독과목_${Date.now().toString(36)}`, visibility: "public" }).select("id").single());
    try {
      const unit = must(await db.from("units").insert({ subject_id: subject.id, no: 1, title: UNIT, sort: 1 }).select("id").single());
      const set = must(await db.from("question_sets").insert({ subject_id: subject.id, title: `${PREFIX}회독 세트` }).select("id").single());
      const ids: string[] = [];
      for (let i = 1; i <= N; i++) {
        const q = must(await db.from("questions").insert({ subject_id: subject.id, set_id: set.id, unit_id: unit.id, ord: i, prompt: promptOf(i), correct_choice: 1, choice_count: 4 }).select("id").single());
        const { error } = await db.from("choices").insert([1, 2, 3, 4].map((ord) => ({ question_id: q.id, ord, text: ord === 1 ? `맞는 선지 ${i}` : `틀린 선지 ${i}-${ord}`, explanation: null })));
        if (error) throw error;
        ids.push(q.id);
      }
      // 앞 3문항만 채점 풀이 기록 (세션 없음 = 세션을 끝냈거나 다른 단원과 묶어 푼 경우와 같다)
      const { error: attErr } = await serviceDb()
        .schema("learning")
        .from("attempts")
        .insert(ids.slice(0, SOLVED).map((question_id) => ({ user_id: s.users.user.id, question_id, selected_ord: 1, is_correct: true })));
      if (attErr) throw attErr;

      await page.setViewportSize({ width: 360, height: 800 });
      await login(page, USER_EMAIL);
      const path = await subjectPath("practice", subject.id);
      await page.goto(path);
      // 시드 풀이는 모두 정답 → 진행 중 1회독의 정답 3/3 100%
      await expect(page.getByText(`1회독 중 ${SOLVED}/${N} · 정답 ${SOLVED}/${SOLVED} 100% · 남은 ${N - SOLVED}문항`, { exact: true })).toBeVisible();
      // 접근 이름에 단원 이름이 든다 ("<단원> 남은 문항 풀기")
      const go = page.getByRole("link", { name: new RegExp(`${UNIT} 남은 문항 풀기$`) });
      await expect(go).toBeVisible();
      // 누르기 전: 주소에 문항 id 가 없고, 화면을 연 것만으로 풀이 세션이 생기지 않는다
      const href = (await go.getAttribute("href")) ?? "";
      expect(href).not.toContain("ids=");
      for (const id of ids) expect(href).not.toContain(id);
      const sessions = await serviceDb().schema("learning").from("quiz_sessions").select("id", { count: "exact", head: true }).eq("user_id", s.users.user.id).eq("subject_id", subject.id);
      expect(sessions.error).toBeNull();
      expect(sessions.count).toBe(0);
      expect((await go.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

      // PC 폭: 회독 막대(제목 "1회독 중 3/5") 가 보인다
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect(page.getByTitle(`1회독 중 ${SOLVED}/${N}`, { exact: true })).toBeVisible();
      await expect(page.getByTitle(`1회독 중 ${SOLVED}/${N}`, { exact: true })).toContainText(`${SOLVED}/${N} · 정답 100%`);
      // PC 는 진행 숫자를 막대가 보이므로 줄에는 "남은 2문항" 만 보인다 (앞부분은 md:hidden 이라 글자는 DOM 에 남는다)
      await expect(page.getByText(new RegExp(`남은 ${N - SOLVED}문항$`))).toBeVisible();

      // 남은 문항 풀기: 남은 2문항만, 주소에 문항 id 가 없다
      await page.setViewportSize({ width: 360, height: 800 });
      await go.click();
      await page.waitForURL(/\/quiz\?/);
      const url = page.url();
      expect(new URL(url).searchParams.get("ids")).toBeNull();
      for (const id of ids) expect(url).not.toContain(id);
      await expect(page.getByText(`1 / ${N - SOLVED}`, { exact: true })).toBeVisible();
      await expect(page.getByText(promptOf(SOLVED + 1)).first()).toBeVisible();
    } finally {
      await db.from("subjects").delete().eq("id", subject.id);
    }
  });
});
