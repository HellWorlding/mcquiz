import { expect, test, type Page } from "@playwright/test";
import { PREFIX, USER_EMAIL } from "./env";
import { serviceDb } from "./seed";
import { login, next, subjectPath, trackPosts } from "./helpers";

/**
 * 복수 정답 10/12: 정답 수만큼 고르면 자동 채점, 그 전에는 다시 누르면 해제. 기록은 서버(record_attempt)가 고른 선지 전부로 채점한다.
 * 시드 과목을 이 파일이 따로 만든다(다른 테스트의 문항 수에 섞이지 않게). 이름이 __e2e_ 로 시작해 globalTeardown 이 지운다.
 */
const LETTERS = ["가", "나", "다", "라", "마", "바"];
const text = (q: number, ord: number, correct: boolean) => `복수${q} ${LETTERS[ord - 1]} ${correct ? "맞음" : "틀림"}`;
const QS = [
  { prompt: "복수 정답 문항 1: 맞는 것을 모두 고르시오", n: 6, correct: [2, 5] },
  { prompt: "복수 정답 문항 2: 맞는 것을 모두 고르시오", n: 4, correct: [1, 3] },
];

let subjectId = "";
const ids: string[] = [];

test.beforeAll(async () => {
  const cat = serviceDb().schema("catalog");
  const subj = await cat.from("subjects").insert({ name: `${PREFIX}복수정답과목_${Date.now().toString(36)}`, visibility: "public" }).select("id").single();
  if (subj.error) throw subj.error;
  subjectId = subj.data.id;
  const set = await cat.from("question_sets").insert({ subject_id: subjectId, title: `${PREFIX}복수정답세트` }).select("id").single();
  if (set.error) throw set.error;
  for (const [i, q] of QS.entries()) {
    const row = await cat.from("questions").insert({ subject_id: subjectId, set_id: set.data.id, ord: i + 1, prompt: q.prompt, correct_choice: null, choice_count: q.n, needs_review: false }).select("id").single();
    if (row.error) throw row.error;
    const choices = Array.from({ length: q.n }, (_, k) => ({ question_id: row.data.id, ord: k + 1, text: text(i + 1, k + 1, q.correct.includes(k + 1)), explanation: null, is_correct: q.correct.includes(k + 1) }));
    const { error } = await cat.from("choices").insert(choices);
    if (error) throw error;
    ids.push(row.data.id);
  }
});

test.afterAll(async () => {
  if (subjectId) await serviceDb().schema("catalog").from("subjects").delete().eq("id", subjectId);
});

const pick = (page: Page, q: number, ord: number) => page.getByRole("button", { name: new RegExp(text(q, ord, QS[q - 1].correct.includes(ord))) });

test.describe("21. 복수 정답 문항 풀이", () => {
  test("정답 수 표시 → 토글로 고르고 해제 → 정답 수만큼 고르면 채점 → 서버 기록·저장함 반영", async ({ page }) => {
    const settle = trackPosts(page);
    await login(page, USER_EMAIL);
    await page.goto(`/quiz?subject=${subjectId}&count=all&order=seq`);
    await expect(page.getByText("1 / 2", { exact: false })).toBeVisible();

    // 문항 1 (선지 6개, 정답 2개): 머리 표시와 고른 수
    await expect(page.getByText("정답 2개", { exact: true })).toBeVisible();
    await expect(page.getByText("0/2 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    await pick(page, 1, 2).click();
    await expect(pick(page, 1, 2)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("1/2 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    // 새로고침(첫 저장 전 = 주소 키 스냅샷) 뒤에도 고르는 중 선지가 돌아온다
    await page.reload();
    await expect(page.getByText("1/2 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    await expect(pick(page, 1, 2)).toHaveAttribute("aria-pressed", "true");
    // 다시 누르면 해제 (채점되지 않음)
    await pick(page, 1, 2).click();
    await expect(pick(page, 1, 2)).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByText("0/2 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    await expect(page.getByText("정답!", { exact: true })).toHaveCount(0);
    // 하나는 클릭, 하나는 단축키(보이는 번호, 6번째 이상이어도 1~9·0)로 → 두 개째에 자동 채점
    await pick(page, 1, 2).click();
    const label = (await pick(page, 1, 5).textContent()) ?? "";
    const shown = Number(/^\d+/.exec(label)?.[0]);
    await page.keyboard.press(String(shown % 10));
    await expect(page.getByText("정답!", { exact: true })).toBeVisible();
    await expect(page.getByText("✓ 정답", { exact: true })).toHaveCount(2);
    await expect(pick(page, 1, 1)).toBeDisabled();
    await settle();
    await next(page, false);

    // 문항 2: 정답 하나 + 오답 하나 → 오답. 정답 선지는 고른 것·놓친 것 모두 "✓ 정답", 고른 오답만 "✗ 오답"
    await expect(page.getByText("2 / 2", { exact: false })).toBeVisible();
    await pick(page, 2, 1).click();
    await expect(page.getByText("오답", { exact: true })).toHaveCount(0);
    // 세션이 생긴 뒤(주소 /quiz/<세션>) 새로고침: 세션 키 스냅샷에서 같은 자리·고르는 중 선지
    await page.waitForURL(/\/quiz\/[0-9a-f-]{36}$/);
    await page.reload();
    await expect(page.getByText("2 / 2", { exact: false })).toBeVisible();
    await expect(page.getByText("1/2 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    await expect(pick(page, 2, 1)).toHaveAttribute("aria-pressed", "true");
    await pick(page, 2, 2).click();
    await expect(page.getByText("오답", { exact: true })).toBeVisible();
    await expect(page.getByText("✓ 정답", { exact: true })).toHaveCount(2);
    await expect(page.getByText("✗ 오답", { exact: true })).toHaveCount(1);
    await expect(page.getByText("놓친 정답", { exact: true })).toHaveCount(0);
    await expect(pick(page, 2, 3)).toHaveClass(/bg-ok-soft/);
    await expect(pick(page, 2, 3)).not.toHaveClass(/border-dashed/);
    await settle();

    // 서버 기록: 고른 선지 전부와 서버 채점
    const learning = serviceDb().schema("learning");
    const rows = await learning.from("attempts").select("question_id, is_correct, attempt_choices(ord)").in("question_id", ids);
    if (rows.error) throw rows.error;
    const byQ = new Map(rows.data.map((r) => [r.question_id, { ok: r.is_correct, ords: r.attempt_choices.map((c) => c.ord).sort((a, b) => a - b) }]));
    expect(byQ.get(ids[0])).toEqual({ ok: true, ords: [2, 5] });
    expect(byQ.get(ids[1])).toEqual({ ok: false, ords: [1, 2] });

    await next(page, true);
    await expect(page.getByText("1 / 2점", { exact: true })).toBeVisible();
    // 결과 목록: 내 답·정답이 선지 여러 개로 보인다
    await expect(page.getByText(new RegExp(`내 답: ${text(2, 1, true)} · ${text(2, 2, false)}`))).toBeVisible();
    await expect(page.getByText(new RegExp(`정답: ${text(2, 1, true)} · ${text(2, 3, true)}`))).toBeVisible();
    await settle();

    await page.goto(`/saved?subject=${subjectId}`);
    await expect(page.getByRole("button", { name: "틀림 1", exact: true })).toBeVisible();
  });
});

test.describe("21b. 레슨 개념 확인의 복수 정답", () => {
  test("정답 수 표시 → 토글 → 정답 수만큼 고르면 채점, 표시 글은 선지 설명으로 읽힌다", async ({ page }) => {
    const cat = serviceDb().schema("catalog");
    const subj = await cat.from("subjects").insert({ name: `${PREFIX}복수정답레슨_${Date.now().toString(36)}`, visibility: "public" }).select("id").single();
    if (subj.error) throw subj.error;
    const sid = subj.data.id;
    try {
      const unit = await cat.from("units").insert({ subject_id: sid, no: 1, title: "지어낸 단원", sort: 1 }).select("id").single();
      if (unit.error) throw unit.error;
      const lesson = await serviceDb().schema("curriculum").from("lessons").insert({ subject_id: sid, unit_id: unit.data.id, title: "지어낸 복수 정답 레슨", body_md: "## 한 쪽\n지어낸 본문입니다.", status: "published" }).select("id").single();
      if (lesson.error) throw lesson.error;
      const q = await cat.from("questions").insert({ subject_id: sid, set_id: null, lesson_id: lesson.data.id, unit_id: unit.data.id, ord: 1, kind: "check", prompt: "확인 문항: 맞는 것을 모두 고르시오", correct_choice: null, choice_count: 4, needs_review: false }).select("id").single();
      if (q.error) throw q.error;
      const ch = await cat.from("choices").insert([1, 2, 3, 4].map((o) => ({ question_id: q.data.id, ord: o, text: `확인 선지 ${o}`, explanation: null, is_correct: o === 1 || o === 3 })));
      if (ch.error) throw ch.error;

      const settle = trackPosts(page);
      await login(page, USER_EMAIL);
      await page.goto(await subjectPath("roadmap", sid));
      await page.getByRole("link", { name: /지어낸 복수 정답 레슨/ }).first().click();
      await page.waitForURL(/\/lesson\//);
      await page.getByRole("button", { name: "개념 확인 풀기 ›" }).click();

      await expect(page.getByText("정답 2개", { exact: true })).toBeVisible();
      const c = (n: number) => page.getByRole("button", { name: `${n}번 선지`, exact: true });
      await c(1).click();
      await expect(c(1)).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByText("1/2 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
      await c(1).click();
      await expect(c(1)).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByText("정답!", { exact: true })).toHaveCount(0);
      // 키를 누르고 있어도(자동 반복) 한 번만 고른다
      await page.keyboard.down("2");
      await page.keyboard.down("2");
      await page.keyboard.up("2");
      await expect(c(2)).toHaveAttribute("aria-pressed", "true");
      await c(2).click();
      await c(1).click();
      await page.keyboard.press("3");
      await expect(page.getByText("정답!", { exact: true })).toBeVisible();
      await expect(c(1)).toHaveAccessibleDescription("✓ 정답");
      await expect(c(3)).toHaveAccessibleDescription("✓ 정답");
      await expect(c(1)).toBeDisabled();
      await settle();

      const rows = await serviceDb().schema("learning").from("attempts").select("is_correct, attempt_choices(ord)").eq("question_id", q.data.id);
      if (rows.error) throw rows.error;
      expect(rows.data.map((r) => ({ ok: r.is_correct, ords: r.attempt_choices.map((x) => x.ord).sort((a, b) => a - b) }))).toEqual([{ ok: true, ords: [1, 3] }]);
    } finally {
      await cat.from("subjects").delete().eq("id", sid);
    }
  });
});
