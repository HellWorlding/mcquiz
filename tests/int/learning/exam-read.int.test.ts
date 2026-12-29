import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeLearningApi, makeLearningDeps } from "@/contexts/learning/server";
import { EXAM_ALREADY_SUBMITTED, type LearningApi, type LearningDeps } from "@/contexts/learning";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * ME1 끝단 검증: 실제 DB(세션 클라이언트 + RLS)에서 응시를 시작하고 응시 화면 읽기 모델을 JSON 으로 만들었을 때
 * 정답·해설·선지 해설·힌트·근거·단원·주제·난이도가 들어 있지 않다. 제출 뒤 결과에는 정답이 있다.
 * (로더·액션은 쿠키 세션이 필요해 여기서는 그 안의 use case 를 같은 deps 조립으로 부른다)
 */
const FORBIDDEN = ["correct_choice", "correctChoice", "explanation", "hint", "source_quote", "sourceQuote", "source_page", "unit_id", "unitId", "topic", "difficulty", "SECRET_", "isCorrect", "is_correct", "correctCount"];

/** service role 로 단원·세트·문항 n개(정답 ord 1, 금지 필드에 값 채움)·선지 4개씩 */
async function seedPaper(subjectId: string, n: number) {
  const cat = serviceDb().schema("catalog");
  const unit = await cat.from("units").insert({ subject_id: subjectId, title: "SECRET_UNIT" }).select("id").single();
  const set = await cat.from("question_sets").insert({ subject_id: subjectId, title: "모의 읽기" }).select("id").single();
  if (unit.error || set.error) throw unit.error ?? set.error;
  const rows = Array.from({ length: n }, (_, i) => ({
    set_id: set.data.id,
    subject_id: subjectId,
    unit_id: unit.data.id,
    ord: i,
    prompt: `문항 ${i + 1}`,
    correct_choice: 1,
    explanation: "SECRET_EXPLANATION",
    hint: "SECRET_HINT",
    topic: "SECRET_TOPIC",
    difficulty: "hard",
    source_quote: "SECRET_QUOTE",
    source_page: 7,
  }));
  const q = await cat.from("questions").insert(rows).select("id, ord").order("ord");
  if (q.error) throw q.error;
  const choices = q.data.flatMap((r) => [1, 2, 3, 4].map((ord) => ({ question_id: r.id, ord, text: `선지${ord}`, explanation: "SECRET_CHOICE" })));
  const c = await cat.from("choices").insert(choices);
  if (c.error) throw c.error;
  return { setId: set.data.id, ids: q.data.map((r) => r.id) };
}

describe("learning 모의고사 읽기 모델 (ME1)", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let paper: Awaited<ReturnType<typeof seedPaper>>;
  let api: LearningApi;
  let deps: LearningDeps;

  beforeAll(async () => {
    subject = await tempSubject("public");
    paper = await seedPaper(subject.id, 3);
    const email = "exam-read@test.local";
    const u = await userDb(email);
    const user: CurrentUser = { id: u.id, email, displayName: null, isAdmin: false, aiLimit: null };
    api = makeLearningApi(u.db, user, { catalog: makeCatalogApi(u.db, user) });
    deps = makeLearningDeps(u.db, user, { catalog: makeCatalogApi(u.db, user) });
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  it("제출 전 응시 화면 응답에 금지 키가 없고, 제출 뒤 결과에는 정답·해설이 있다", async () => {
    const s = await api.startExam({ subjectId: subject.id, setId: paper.setId, durationSec: 300 });
    if (!s.ok) throw new Error(s.error);
    const id = s.data.sittingId;
    expect((await api.saveExamAnswer({ sittingId: id, questionId: paper.ids[0], selectedOrds: [1] })).ok).toBe(true);
    expect((await api.saveExamAnswer({ sittingId: id, questionId: paper.ids[1], selectedOrds: [2], confused: true })).ok).toBe(true);

    const p = await api.getExamPaper({ id });
    if (!p.ok) throw new Error(p.error);
    const json = JSON.stringify(p);
    for (const k of FORBIDDEN) expect(json, k).not.toContain(k);
    // 금지어 목록에 없는 새 필드도 막는다: 문항·선지는 정해진 키만
    for (const item of p.data.questions) {
      // answerCount = 정답 수만(Q-26 A). 어느 선지가 정답인지는 없다
      expect(Object.keys(item.question ?? {}).sort()).toEqual(["answerCount", "choices", "format", "id", "prompt"]);
      for (const c of item.question?.choices ?? []) expect(Object.keys(c).sort()).toEqual(["ord", "text"]);
    }
    expect(p.data.questions.map((x) => [x.number, x.question?.id])).toEqual(paper.ids.map((q, i) => [i + 1, q]));
    expect(p.data.questions[0].question?.choices).toEqual([1, 2, 3, 4].map((ord) => ({ ord, text: `선지${ord}` })));
    expect(p.data.questions.map((x) => x.question?.answerCount)).toEqual([1, 1, 1]);
    expect(p.data.answers.map((a) => [a.questionId, a.selectedOrds]).sort()).toEqual([[paper.ids[0], [1]], [paper.ids[1], [2]]].sort());

    // 결과는 제출 전엔 없다
    expect((await api.getExamResult({ id })).ok).toBe(false);
    const sub = await api.submitExam({ sittingId: id });
    expect(sub.ok).toBe(true);
    expect(JSON.stringify(sub)).not.toContain("SECRET_");
    expect(await api.getExamPaper({ id })).toEqual({ ok: false, error: "이미 제출된 응시입니다" });
    // 제출된 응시에 답 저장: DB 문장("이미 제출한 응시")을 화면이 가르는 코드로 바꾼다 — DB 문구가 바뀌면 여기서 깨진다
    expect(await api.saveExamAnswer({ sittingId: id, questionId: paper.ids[0], selectedOrds: [1] })).toEqual({ ok: false, error: EXAM_ALREADY_SUBMITTED });

    const r = await api.getExamResult({ id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.summary).toEqual({ total: 3, correct: 1, wrong: 1, unanswered: 1 });
    expect(r.data.score).toEqual({ kind: "ratio", correct: 1, total: 3, percent: 33 });
    expect(r.data.review.map((x) => x.number)).toEqual([2, 3]);
    expect(r.data.rest.map((x) => x.number)).toEqual([1]);
    expect(r.data.rest[0].question).toMatchObject({ correct_choice: 1, explanation: "SECRET_EXPLANATION", hint: "SECRET_HINT" });
    expect(r.data.submitReason).toBe("manual");
  });

  it("복수 정답 문항(MA17·MA15): 응시 중 응답에 정답 표시가 없고, 제출 뒤 집합 채점·결과에 고른 선지 목록과 정답 표시", async () => {
    const mp = await seedPaper(subject.id, 3);
    const cat = serviceDb().schema("catalog");
    // 문항 2·3 을 정답 1·3 인 복수 정답 문항으로 (옛 열 null 먼저 — 동기화 트리거가 커밋 때 선지를 옛 열에 맞춘다)
    for (const id of mp.ids.slice(1)) {
      expect((await cat.from("questions").update({ correct_choice: null }).eq("id", id)).error).toBeNull();
      expect((await cat.from("choices").update({ is_correct: true }).eq("question_id", id).in("ord", [1, 3])).error).toBeNull();
    }
    const s = await api.startExam({ subjectId: subject.id, setId: mp.setId, durationSec: 300 });
    if (!s.ok) throw new Error(s.error);
    const id = s.data.sittingId;
    for (const [i, selectedOrds] of [[0, [1]], [1, [3, 1]], [2, [1]]] as const) {
      expect((await api.saveExamAnswer({ sittingId: id, questionId: mp.ids[i], selectedOrds: [...selectedOrds] })).ok).toBe(true);
    }
    const p = await api.getExamPaper({ id });
    if (!p.ok) throw new Error(p.error);
    for (const k of FORBIDDEN) expect(JSON.stringify(p), k).not.toContain(k);
    expect(p.data.questions.map((x) => x.question?.answerCount)).toEqual([1, 2, 2]);
    expect(p.data.answers.map((a) => [mp.ids.indexOf(a.questionId), a.selectedOrds]).sort()).toEqual([[0, [1]], [1, [1, 3]], [2, [1]]]);

    expect((await api.submitExam({ sittingId: id })).ok).toBe(true);
    const r = await api.getExamResult({ id });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.summary).toEqual({ total: 3, correct: 2, wrong: 1, unanswered: 0 });
    const items = [...r.data.rest, ...r.data.review].sort((a, b) => a.number - b.number);
    expect(items.map((x) => [x.status, x.answer.selectedOrds])).toEqual([["correct", [1]], ["correct", [1, 3]], ["wrong", [1]]]);
    expect(items[1].question.choices.filter((c) => c.is_correct).map((c) => c.ord)).toEqual([1, 3]);
  });

  it("저장소 findOpen·lastDurationFor: paperRef jsonb 같음 필터가 PostgREST 에서 동작한다", async () => {
    const s = await api.startExam({ subjectId: subject.id, setId: paper.setId, durationSec: 900 });
    if (!s.ok) throw new Error(s.error);
    const ref = { setId: paper.setId };
    const other = { setId: "00000000-0000-0000-0000-000000000000" };
    expect((await deps.exams.findOpen(subject.id, ref))?.id).toBe(s.data.sittingId);
    expect(await deps.exams.findOpen(subject.id, other)).toBeNull();
    expect(await deps.exams.lastDurationFor(subject.id, ref)).toBe(900);
    expect(await deps.exams.lastDurationFor(subject.id, other)).toBeNull();
  });

  it("questionInOpenExam: 진행 중 응시의 문항만 true, 남의 응시는 RLS 로 안 보이고, 제출하면 false", async () => {
    const s = await api.startExam({ subjectId: subject.id, setId: paper.setId, durationSec: 900 });
    if (!s.ok) throw new Error(s.error);
    expect((await deps.exams.openContaining(paper.ids[0])).map((x) => x.id)).toContain(s.data.sittingId);
    expect(await api.questionInOpenExam(paper.ids[0])).toEqual({ ok: true, data: true });
    // 시험지에 없는 문항
    expect(await api.questionInOpenExam("00000000-0000-0000-0000-000000000000")).toEqual({ ok: true, data: false });
    // 다른 사용자는 이 응시를 보지 못한다
    const email = "exam-read-other@test.local";
    const o = await userDb(email);
    const other: CurrentUser = { id: o.id, email, displayName: null, isAdmin: false, aiLimit: null };
    const otherApi = makeLearningApi(o.db, other, { catalog: makeCatalogApi(o.db, other) });
    expect(await otherApi.questionInOpenExam(paper.ids[0])).toEqual({ ok: true, data: false });
    // 제출하면 풀린다 (앞 테스트가 남긴 미제출 응시는 같은 시험지라 start 가 이 응시로 이어 준다)
    expect((await api.submitExam({ sittingId: s.data.sittingId })).ok).toBe(true);
    expect(await deps.exams.openContaining(paper.ids[0])).toEqual([]);
    expect(await api.questionInOpenExam(paper.ids[0])).toEqual({ ok: true, data: false });
  });
});
