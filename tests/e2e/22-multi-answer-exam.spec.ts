import { expect, test, type Page } from "@playwright/test";
import { PREFIX, USER_EMAIL } from "./env";
import { serviceDb } from "./seed";
import { login, subjectPath, trackPosts } from "./helpers";

/**
 * 복수 정답 11/12: 모의고사에서 정답 수까지 토글로 고르고(다시 누르면 해제, 찬 뒤 다른 선지는 그대로), 응시 중에는 정답·정오가 보이지 않으며,
 * 제출 뒤 결과 화면은 고른 정답·놓친 정답 초록, 고른 오답 빨강.
 * 모의고사 전용 과목을 이 파일이 따로 만든다(이름이 __e2e_ 로 시작해 globalTeardown 도 지운다).
 */
const LETTERS = ["가", "나", "다", "라", "마", "바"];
const text = (q: number, ord: number) => `시험${q} 선지 ${LETTERS[ord - 1]}`;
const explain = (q: number) => `시험${q} 문항 해설 비공개`;
const QS = [
  { prompt: "시험 복수 정답 문항: 해당하는 것을 모두 고르시오", n: 6, correct: [1, 3, 5] },
  { prompt: "시험 단일 정답 문항: 하나를 고르시오", n: 4, correct: [2] },
];

let subjectId = "";
let setId = "";
const ids: string[] = [];

test.beforeAll(async () => {
  const cat = serviceDb().schema("catalog");
  const subj = await cat.from("subjects").insert({ name: `${PREFIX}복수정답모의고사_${Date.now().toString(36)}`, visibility: "public", exam_only: true }).select("id").single();
  if (subj.error) throw subj.error;
  subjectId = subj.data.id;
  const set = await cat.from("question_sets").insert({ subject_id: subjectId, title: `${PREFIX}복수정답회차` }).select("id").single();
  if (set.error) throw set.error;
  setId = set.data.id;
  // 문제지 인쇄는 단원 있는 문항만 싣는다
  const unit = await cat.from("units").insert({ subject_id: subjectId, no: 1, title: "복수정답단원" }).select("id").single();
  if (unit.error) throw unit.error;
  for (const [i, q] of QS.entries()) {
    const single = q.correct.length === 1 ? q.correct[0] : null;
    const row = await cat.from("questions").insert({ subject_id: subjectId, set_id: setId, unit_id: unit.data.id, ord: i + 1, prompt: q.prompt, explanation: explain(i + 1), correct_choice: single, choice_count: q.n, needs_review: false }).select("id").single();
    if (row.error) throw row.error;
    const choices = Array.from({ length: q.n }, (_, k) => ({ question_id: row.data.id, ord: k + 1, text: text(i + 1, k + 1), explanation: null, is_correct: q.correct.includes(k + 1) }));
    const { error } = await cat.from("choices").insert(choices);
    if (error) throw error;
    ids.push(row.data.id);
  }
});

test.afterAll(async () => {
  if (subjectId) await serviceDb().schema("catalog").from("subjects").delete().eq("id", subjectId);
});

const pick = (page: Page, q: number, ord: number) => page.getByRole("button", { name: new RegExp(`${text(q, ord)}$`) });
const bubble = (page: Page, row: number, circled: string) => page.locator("aside").getByRole("button", { name: `${row} ${circled}`, exact: true });
const pressed = async (page: Page, q: number, want: number[]) => {
  for (let ord = 1; ord <= QS[q - 1].n; ord++) await expect(pick(page, q, ord)).toHaveAttribute("aria-pressed", String(want.includes(ord)));
};

test.describe("22. 복수 정답 모의고사", () => {
  test("정답 수 표시·토글·상한 → 응시 중 정답 안 보임(/chat 포함) → 제출 뒤 결과 색", async ({ page }) => {
    const settle = trackPosts(page);
    await login(page, USER_EMAIL);
    await page.goto(`/exam/start?set=${setId}`);
    await page.getByRole("button", { name: "시험 시작", exact: true }).click();
    await page.waitForURL(/\/exam\/[0-9a-f-]{36}$/);
    const sittingUrl = page.url();

    // 문항 1 (선지 6개, 정답 3개): 머리에 정답 수와 고른 수, 답안지 버블은 ⑥ 까지
    await expect(page.getByText("정답 3개", { exact: true })).toBeVisible();
    await expect(page.getByText("0/3 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    await expect(bubble(page, 1, "⑥")).toBeVisible();
    await pick(page, 1, 1).click();
    await pick(page, 1, 2).click();
    await pick(page, 1, 3).click();
    await expect(page.getByText("3/3 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    await pressed(page, 1, [1, 2, 3]);
    // 3개가 찬 상태에서 다른 선지(4)를 누르면 바뀌지 않고 안내
    await pick(page, 1, 4).click();
    await expect(page.getByText("3개를 모두 골랐습니다. 바꾸려면 고른 선지를 다시 눌러 해제하세요.", { exact: true })).toBeVisible();
    await pressed(page, 1, [1, 2, 3]);
    // 다시 누르면 해제(토글) → 답안지 버블에서 5번을 더한다
    await pick(page, 1, 3).click();
    await expect(page.getByText("2/3 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    await bubble(page, 1, "⑤").click();
    await pressed(page, 1, [1, 2, 5]);
    for (const [c, on] of [["①", true], ["②", true], ["③", false], ["⑤", true]] as const) await expect(bubble(page, 1, c)).toHaveAttribute("aria-pressed", String(on));
    await settle();

    // 새로고침 뒤 고른 선지 전부가 돌아온다(첫 선지만이 아니라)
    await page.reload();
    await expect(page.getByText("3/3 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    await pressed(page, 1, [1, 2, 5]);

    // 응시 중 정답 수가 줄면(3 → 2) 되살린 3개를 지우지 않고 넘친다고 알린다. 되돌리면 안내도 사라진다
    const choicesDb = () => serviceDb().schema("catalog").from("choices");
    const over = page.getByText("3개를 골랐습니다. 2개까지 고를 수 있으니 고른 선지를 다시 눌러 줄이세요.", { exact: true });
    expect((await choicesDb().update({ is_correct: false }).eq("question_id", ids[0]).eq("ord", 3)).error).toBeNull();
    await page.reload();
    await expect(over).toBeVisible();
    await pressed(page, 1, [1, 2, 5]);
    expect((await choicesDb().update({ is_correct: true }).eq("question_id", ids[0]).eq("ord", 3)).error).toBeNull();
    await page.reload();
    await expect(page.getByText("3/3 고름 · 다시 누르면 해제", { exact: true })).toBeVisible();
    await expect(over).toHaveCount(0);

    // 응시 중: 정답·정오·해설이 응답 어디에도 없다
    const res = await page.goto(sittingUrl);
    await expect(page.getByText("정답 3개", { exact: true })).toBeVisible();
    for (const body of [(await res?.text()) ?? "", await page.content()]) {
      expect(body).toContain(text(1, 1));
      for (const b of ["is_correct", "isCorrect", "correct_choice", explain(1), explain(2), "정답!"]) expect(body, `응시 응답에 "${b}"`).not.toContain(b);
    }

    // 문항 2 (단일 정답): 정답 수 표시 없음, 다른 선지를 누르면 바꿔 고르고 같은 선지를 다시 누르면 해제
    await page.getByRole("button", { name: "다음", exact: true }).last().click();
    await expect(page.getByText(QS[1].prompt)).toBeVisible();
    await expect(page.getByText(/^정답 \d+개$/)).toHaveCount(0);
    await pick(page, 2, 4).click();
    await pick(page, 2, 2).click();
    await pressed(page, 2, [2]);
    await pick(page, 2, 2).click();
    await pressed(page, 2, []);
    await page.keyboard.press("2");
    await pressed(page, 2, [2]);
    await settle();

    // 응시 중 문항을 /chat 으로 열어도 정답 표시·해설이 없다 — 화면뿐 아니라 응답 본문(HTML·RSC)에도
    const chat = await page.goto(`/chat?subject=${subjectId}&question=${ids[0]}`);
    await expect(page.getByText(text(1, 1))).toBeVisible();
    await expect(page.getByText(/✓/)).toHaveCount(0);
    await expect(page.getByText(explain(1))).toHaveCount(0);
    for (const body of [(await chat?.text()) ?? "", await page.content()]) {
      expect(body).toContain(text(1, 1));
      for (const b of [explain(1), '"correct":true', '\\"correct\\":true', "is_correct", "isCorrect"]) expect(body, `/chat 응답에 "${b}"`).not.toContain(b);
    }

    // 제출 → 결과
    await page.goto(sittingUrl);
    await page.getByRole("button", { name: "답안 제출", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "제출", exact: true }).click();
    await page.waitForURL(/\/result$/);

    // 문항 1: [1,2,5] 를 골랐고 정답 [1,3,5] → 오답. 고른 정답(1·5)·놓친 정답(3) 초록, 고른 오답(2) 빨강, 나머지(4·6) 무색
    const row = (q: number, ord: number) => page.locator("ul > li").filter({ hasText: text(q, ord) });
    await expect(page.getByText("정답 미지정", { exact: true })).toHaveCount(0);
    for (const ord of [1, 3, 5]) await expect(row(1, ord)).toHaveClass(/border-ok bg-ok-soft/);
    await expect(row(1, 2)).toHaveClass(/border-bad bg-bad-soft/);
    for (const ord of [4, 6]) await expect(row(1, ord)).not.toHaveClass(/border-ok|border-bad/);
    await expect(row(1, 3)).not.toContainText("내 답");
    await expect(row(1, 5)).toContainText("내 답");
    // 문항 2: 정답
    await expect(row(2, 2)).toHaveClass(/border-ok bg-ok-soft/);
    await expect(page.getByText(explain(1))).toBeVisible();
    await expect(page.getByText("1 / 2문항 · 50점", { exact: true })).toBeVisible();

    // 문제지 인쇄 정답표·정답 해설: 복수 정답은 번호를 이어서 (모의고사 전용 과목은 문제 풀기 화면이 없으므로 잠깐 일반 과목으로)
    expect((await serviceDb().schema("catalog").from("subjects").update({ exam_only: false }).eq("id", subjectId)).error).toBeNull();
    await page.goto(`${await subjectPath("practice", subjectId)}/print?mode=answers`);
    const key = page.getByTestId("worksheet-answers");
    await expect(key.getByText("1-①③⑤", { exact: true })).toBeVisible();
    await expect(key.getByText("2-②", { exact: true })).toBeVisible();
    await page.goto(`${await subjectPath("practice", subjectId)}/print?mode=explanations`);
    await expect(page.getByTestId("worksheet-answers").getByText("1. 정답 ①③⑤", { exact: true })).toBeVisible();
  });
});
