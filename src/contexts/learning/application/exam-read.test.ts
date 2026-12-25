import { describe, expect, it } from "vitest";
import { fakeDeps, makeQuestion, stat, user } from "./fakes.test-util";
import { getExamPaper, getExamResult, questionInOpenExam, saveExamAnswer, startExam, submitExam } from "./exam";
import type { QuizQuestion } from "../domain/types";

const T0 = "2026-12-02T00:00:00.000Z";
const at = (sec: number) => new Date(Date.parse(T0) + sec * 1000).toISOString();
const ids = ["q1", "q2", "q3", "q4"];
/** 금지 필드에 모두 값을 채운 문항 (ME1 검사용) */
const full = (id: string, over: Partial<QuizQuestion> = {}) =>
  makeQuestion(id, {
    correct_choice: Number(id.slice(1)),
    explanation: "SECRET_EXPLANATION",
    hint: "SECRET_HINT",
    topic: "SECRET_TOPIC",
    difficulty: "hard",
    tags: ["SECRET_TAG"],
    source_quote: "SECRET_QUOTE",
    source_page: 77,
    choices: [1, 2, 3, 4].map((ord) => ({ ord, text: `선지${ord}`, explanation: "SECRET_CHOICE_EXPL" })),
    ...over,
  });
const FORBIDDEN = ["correct_choice", "explanation", "hint", "source_quote", "source_page", "unit_id", "topic", "difficulty", "tags", "points", "SECRET_", "unitA", "isCorrect", "correctCount", "correct"];

async function started(opts: { questions?: QuizQuestion[]; stats?: ReturnType<typeof stat>[] } = {}) {
  const f = fakeDeps(user, { now: T0, questions: opts.questions ?? ids.map((id) => full(id)), stats: opts.stats ?? [], examKey: { q1: 1, q2: 2, q3: 3, q4: 4 } });
  const r = await startExam(f.deps, { subjectId: "S", setId: "set1", durationSec: 600 });
  if (!r.ok) throw new Error(r.error);
  return { ...f, id: r.data.sittingId };
}
/** catalog 에서 문항 하나가 사라진 것처럼 (삭제·비가독) */
const hide = (deps: Awaited<ReturnType<typeof started>>["deps"], gone: string) => {
  const orig = deps.catalog.questionsByIds;
  deps.catalog.questionsByIds = async (xs) => (await orig(xs)).filter((q) => q.id !== gone);
};

describe("getExamPaper (응시 화면)", () => {
  it("ME1: 응답 JSON 에 정답·해설·힌트·근거·단원·주제·태그·난이도가 없다", async () => {
    const { deps, id } = await started();
    await saveExamAnswer(deps, { sittingId: id, questionId: "q1", selectedOrds: [2], confused: true });
    const r = await getExamPaper(deps, { id });
    expect(r.ok).toBe(true);
    const json = JSON.stringify(r);
    for (const k of FORBIDDEN) expect(json).not.toContain(k);
    expect(r.ok && r.data.questions[0]).toEqual({ number: 1, question: { id: "q1", prompt: "문제 q1", format: "markdown", choices: [1, 2, 3, 4].map((ord) => ({ ord, text: `선지${ord}` })), answerCount: 1 } });
    expect(r.ok && r.data.answers).toEqual([{ questionId: "q1", selectedOrds: [2], confused: true }]);
    expect(r.ok && r.data.remainingSec).toBe(600);
  });

  it("번호는 sitting.questionIds 순서 — 빠진 문항은 question null, 뒤 번호는 그대로", async () => {
    const { deps, id } = await started();
    hide(deps, "q2");
    const r = await getExamPaper(deps, { id });
    expect(r.ok && r.data.questions.map((x) => [x.number, x.question?.id ?? null])).toEqual([[1, "q1"], [2, null], [3, "q3"], [4, "q4"]]);
  });

  it("catalog 반환 순서가 달라도 시험지 순서를 따른다", async () => {
    const { deps, id } = await started();
    const orig = deps.catalog.questionsByIds;
    deps.catalog.questionsByIds = async (xs) => (await orig(xs)).reverse();
    const r = await getExamPaper(deps, { id });
    expect(r.ok && r.data.questions.map((x) => x.question?.id)).toEqual(ids);
  });

  it("제출된 응시·읽을 때 시간 초과로 확정된 응시는 err", async () => {
    const a = await started();
    await submitExam(a.deps, { sittingId: a.id });
    expect(await getExamPaper(a.deps, { id: a.id })).toEqual({ ok: false, error: "이미 제출된 응시입니다" });
    const b = await started();
    b.st.now = at(700);
    expect(await getExamPaper(b.deps, { id: b.id })).toEqual({ ok: false, error: "이미 제출된 응시입니다" });
  });

  it("비로그인·남의 응시는 err", async () => {
    const { st, id } = await started();
    expect((await getExamPaper(fakeDeps(null).deps, { id })).ok).toBe(false);
    const other = fakeDeps({ ...user, id: "u2" });
    other.st.exams = st.exams;
    expect(await getExamPaper(other.deps, { id })).toEqual({ ok: false, error: "응시를 찾을 수 없습니다" });
  });
});

describe("getExamResult (결과 화면)", () => {
  /** q1 맞음, q2 틀림, q3 안 품, q4 맞음+헷갈림 → 60초 뒤 제출 */
  async function submitted(opts: Parameters<typeof started>[0] = {}) {
    const f = await started(opts);
    await saveExamAnswer(f.deps, { sittingId: f.id, questionId: "q1", selectedOrds: [1] });
    await saveExamAnswer(f.deps, { sittingId: f.id, questionId: "q2", selectedOrds: [3] });
    await saveExamAnswer(f.deps, { sittingId: f.id, questionId: "q4", selectedOrds: [4], confused: true });
    f.st.now = at(60);
    await submitExam(f.deps, { sittingId: f.id });
    return f;
  }

  it("미제출 응시는 err", async () => {
    const { deps, id } = await started();
    expect(await getExamResult(deps, { id })).toEqual({ ok: false, error: "아직 제출하지 않은 응시입니다" });
  });

  it("복수 정답(MA12·MA15): 고른 집합 = 정답 집합일 때만 맞음, 일부만 고르면 틀림, 고른 선지가 없으면 안 품(점수상 오답)", async () => {
    const f = fakeDeps(user, { now: T0, questions: ids.map((id) => full(id)), examKey: { q1: [1, 3], q2: [1, 3], q3: 3, q4: [2, 4] } });
    const s = await startExam(f.deps, { subjectId: "S", setId: "set1", durationSec: 600 });
    if (!s.ok) throw new Error(s.error);
    const id = s.data.sittingId;
    for (const [questionId, selectedOrds] of [["q1", [3, 1]], ["q2", [1]], ["q4", []]] as const) await saveExamAnswer(f.deps, { sittingId: id, questionId, selectedOrds: [...selectedOrds], confused: questionId === "q4" });
    expect((await submitExam(f.deps, { sittingId: id })).ok).toBe(true);
    const r = await getExamResult(f.deps, { id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.summary).toEqual({ total: 4, correct: 1, wrong: 1, unanswered: 2 });
    expect([...r.data.rest, ...r.data.review].sort((x, y) => x.number - y.number).map((x) => [x.status, x.answer.selectedOrds])).toEqual([
      ["correct", [1, 3]],
      ["wrong", [1]],
      ["unanswered", []],
      ["unanswered", []],
    ]);
  });

  it("배점이 없는 문항이 있으면 ratio, 요약·소요 시간·사유", async () => {
    const { deps, id } = await submitted();
    const r = await getExamResult(deps, { id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.score).toEqual({ kind: "ratio", correct: 2, total: 4, percent: 50 });
    expect(r.data.summary).toEqual({ total: 4, correct: 2, wrong: 1, unanswered: 1 });
    expect(r.data).toMatchObject({ submitReason: "manual", elapsedSec: 60, missingNumbers: [] });
  });

  it("배점이 전부 있으면 points", async () => {
    const { deps, id } = await submitted({ questions: ids.map((q, i) => full(q, { points: i + 1 })) });
    const r = await getExamResult(deps, { id });
    expect(r.ok && r.data.score).toEqual({ kind: "points", earned: 1 + 4, max: 10 });
  });

  it("review = 틀림·안 품·헷갈림·저장함, rest = 나머지 맞음. 결과에는 정답·해설이 있다", async () => {
    const { deps, id } = await submitted();
    const r = await getExamResult(deps, { id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.review.map((x) => [x.number, x.status, x.answer])).toEqual([
      [2, "wrong", { selectedOrds: [3], confused: false, isCorrect: false }],
      [3, "unanswered", { selectedOrds: [], confused: false, isCorrect: false }],
      [4, "correct", { selectedOrds: [4], confused: true, isCorrect: true }],
    ]);
    expect(r.data.rest.map((x) => x.number)).toEqual([1]);
    expect(r.data.rest[0].question).toMatchObject({ correct_choice: 1, explanation: "SECRET_EXPLANATION" });
  });

  it("저장함에 있는 맞은 문항은 review 로", async () => {
    const { deps, id } = await submitted({ stats: [stat("q1", { saved: true })] });
    const r = await getExamResult(deps, { id });
    expect(r.ok && r.data.review.map((x) => x.number)).toEqual([1, 2, 3, 4]);
    expect(r.ok && r.data.rest).toEqual([]);
  });

  it("빠진 문항: 목록에서만 빼고 번호로 알린다. 머리 점수·요약은 DB 확정값(배점이 있어도 ratio)", async () => {
    const { deps, id } = await submitted({ questions: ids.map((q, i) => full(q, { points: i + 1 })) });
    hide(deps, "q2");
    const r = await getExamResult(deps, { id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.missingNumbers).toEqual([2]);
    expect(r.data.summary).toEqual({ total: 4, correct: 2, wrong: 1, unanswered: 1 });
    expect(r.data.score).toEqual({ kind: "ratio", correct: 2, total: 4, percent: 50 });
    expect([...r.data.review, ...r.data.rest].map((x) => x.number).sort()).toEqual([1, 3, 4]);
  });
});

describe("questionInOpenExam (챗봇의 정답 공개 끄기, D-049)", () => {
  it("진행 중 응시의 문항이면 true, 시험지에 없는 문항은 false", async () => {
    const { deps } = await started();
    expect(await questionInOpenExam(deps, { questionId: "q1" })).toEqual({ ok: true, data: true });
    expect(await questionInOpenExam(deps, { questionId: "other" })).toEqual({ ok: true, data: false });
  });
  it("제출하면 false (결과 화면에서 근거를 물을 수 있다)", async () => {
    const { deps, id } = await started();
    await submitExam(deps, { sittingId: id });
    expect(await questionInOpenExam(deps, { questionId: "q1" })).toEqual({ ok: true, data: false });
  });
  it("마감 + 유예가 지난 미제출 응시는 진행 중이 아니다. 읽기만 하고 확정하지 않는다", async () => {
    const { deps, st, id } = await started();
    st.now = at(600 + 5);
    expect(await questionInOpenExam(deps, { questionId: "q1" })).toEqual({ ok: true, data: true }); // 유예 안
    st.now = at(600 + 6);
    expect(await questionInOpenExam(deps, { questionId: "q1" })).toEqual({ ok: true, data: false });
    expect(st.exams.find((x) => x.id === id)?.submittedAt).toBeNull();
  });
  it("남의 응시는 보지 않는다. 비로그인은 false", async () => {
    const { st } = await started();
    const other = fakeDeps({ ...user, id: "someone-else" }, { now: T0, exams: st.exams });
    expect(await questionInOpenExam(other.deps, { questionId: "q1" })).toEqual({ ok: true, data: false });
    expect(await questionInOpenExam(fakeDeps(null, { now: T0, exams: st.exams }).deps, { questionId: "q1" })).toEqual({ ok: true, data: false });
  });
  it("저장소가 실패하면 err (호출자가 정답을 넣은 채 진행하지 않게)", async () => {
    const { deps } = await started();
    deps.exams.openContaining = async () => { throw new Error("db down"); };
    expect(await questionInOpenExam(deps, { questionId: "q1" })).toEqual({ ok: false, error: "db down" });
  });
});
