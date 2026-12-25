import { describe, expect, it, vi } from "vitest";
import { catalogQuestionReader, knowledgeEvidence, learningRecords, type CatalogReadApi } from "./variant-adapters";

const unit = (id: string, parentId: string | null, no: number | null, title: string) => ({ id, subjectId: "s1", parentId, no, title, sort: 0, priority: null });
const q = (over: Record<string, unknown> = {}) => ({
  id: "q1", subjectId: "s1", unitId: "u2", prompt: "문제", correctChoice: 2, explanation: "해설", difficulty: "hard",
  choices: [{ ord: 2, text: "B", explanation: "b해", isCorrect: true }, { ord: 1, text: "A", explanation: null, isCorrect: false }],
  ...over,
});
const catalog = (over: Partial<Record<keyof CatalogReadApi, unknown>> = {}) =>
  ({
    getSubject: async (id: string) => (id === "s1" ? { id, name: "과목", visibility: "public" } : id === "p1" ? { id, name: "내 과목", visibility: "personal" } : null),
    listUnits: async () => [unit("u1", null, 1, "큰 단원"), unit("u2", "u1", 3, "작은 단원")],
    questionsByIds: async (ids: string[]) => ids.map((id) => q({ id })),
    questionIds: async () => ["q1", "q2"],
    ...over,
  }) as unknown as CatalogReadApi;

describe("원 문항 읽기 어댑터", () => {
  it("선지를 ord 순으로, 정답 위치·난이도·단원 경로·과목 이름을 채운다", async () => {
    const r = await catalogQuestionReader(catalog()).getQuestions(["q1"]);
    expect(r.ok && r.data[0]).toMatchObject({
      id: "q1", subjectId: "s1", subjectName: "과목", prompt: "문제", correctIndex: 1, explanation: "해설", difficulty: 3, passage: false, isPersonal: false,
      choices: [{ text: "A" }, { text: "B", explanation: "b해" }],
    });
    expect(r.ok && r.data[0].unitPath).toHaveLength(2);
  });
  it("개인 과목 문항은 isPersonal", async () => {
    const r = await catalogQuestionReader(catalog()).getQuestions(["q1"]);
    expect(r.ok).toBe(true);
    const c = catalog({ questionsByIds: async () => [q({ subjectId: "p1", unitId: null })] });
    const p = await catalogQuestionReader(c).getQuestions(["q1"]);
    expect(p.ok && p.data[0]).toMatchObject({ isPersonal: true });
    expect(p.ok && p.data[0].unitPath).toBeUndefined();
  });
  it("과목을 못 읽거나 정답이 없는 문항은 결과에서 빠진다", async () => {
    const noMark = [{ ord: 1, text: "A", explanation: null, isCorrect: false }, { ord: 2, text: "B", explanation: null, isCorrect: false }];
    const c = catalog({ questionsByIds: async () => [q({ id: "a", subjectId: "zz" }), q({ id: "b", correctChoice: null, choices: noMark }), q({ id: "c", correctChoice: 9, choices: noMark }), q({ id: "d" })] });
    const r = await catalogQuestionReader(c).getQuestions(["a", "b", "c", "d"]);
    expect(r.ok && r.data.map((x) => x.id)).toEqual(["d"]);
  });
  it("복수 정답 문항은 변형 원본에서 빠진다 (생성기는 단일 정답만, PRD-multi-answer §5.5). 정답은 선지의 정답 표시로 정한다", async () => {
    const marks = (correct: number[]) => [3, 1, 2].map((ord) => ({ ord, text: `선지 ${ord}`, explanation: null, isCorrect: correct.includes(ord) }));
    const c = catalog({ questionsByIds: async () => [q({ id: "m", correctChoice: null, choices: marks([1, 3]) }), q({ id: "s", correctChoice: null, choices: marks([3]) })] });
    const r = await catalogQuestionReader(c).getQuestions(["m", "s"]);
    expect(r.ok && r.data.map((x) => [x.id, x.correctIndex, x.choices.map((ch) => ch.text)])).toEqual([["s", 2, ["선지 1", "선지 2", "선지 3"]]]);
  });
  it("개념 확인 문항은 변형 원본으로 읽히지 않는다", async () => {
    const c = catalog({ questionsByIds: async () => [q({ id: "a", kind: "check" }), q({ id: "b", kind: "normal" })] });
    const r = await catalogQuestionReader(c).getQuestions(["a", "b"]);
    expect(r.ok && r.data.map((x) => x.id)).toEqual(["b"]);
  });
  it("같은 id 는 한 번만 묻고 예외는 err 로", async () => {
    const byIds = vi.fn(async (ids: string[]) => ids.map((id) => q({ id })));
    await catalogQuestionReader(catalog({ questionsByIds: byIds })).getQuestions(["q1", "q1"]);
    expect(byIds).toHaveBeenCalledWith(["q1"]);
    const r = await catalogQuestionReader(catalog({ questionsByIds: async () => { throw new Error("boom"); } })).getQuestions(["q1"]);
    expect(r).toEqual({ ok: false, error: "boom" });
  });
  it("과목의 기존 질문문 목록", async () => {
    const r = await catalogQuestionReader(catalog({ questionsByIds: async (ids: string[]) => ids.map((id) => q({ id, prompt: `p-${id}` })) })).promptsInSubject("s1");
    expect(r).toEqual({ ok: true, data: ["p-q1", "p-q2"] });
    const e = await catalogQuestionReader(catalog({ questionIds: async () => { throw new Error("x"); } })).promptsInSubject("s1");
    expect(e.ok).toBe(false);
  });
});

describe("근거 어댑터", () => {
  const hit = (id: string, heading: string | null) => ({ id, heading, content: `내용 ${id}` });
  const source = { id: "q1" } as Parameters<ReturnType<typeof knowledgeEvidence>["evidenceFor"]>[0];
  it("상위 limit 개를 모델용 모양으로 줄인다", async () => {
    const ev = knowledgeEvidence({ findEvidence: async () => ({ ok: true, data: { hits: [hit("c1", "제목"), hit("c2", null), hit("c3", null)], unitTitle: null } }) } as never);
    const r = await ev.evidenceFor(source, 2);
    expect(r).toEqual({ ok: true, data: [{ chunkId: "c1", heading: "제목", content: "내용 c1" }, { chunkId: "c2", content: "내용 c2" }] });
  });
  it("실패·예외는 err", async () => {
    expect(await knowledgeEvidence({ findEvidence: async () => ({ ok: false, error: "no" }) } as never).evidenceFor(source, 5)).toEqual({ ok: false, error: "no" });
    expect((await knowledgeEvidence({ findEvidence: async () => { throw new Error("t"); } } as never).evidenceFor(source, 5)).ok).toBe(false);
  });
});

describe("기록 어댑터", () => {
  it("learning.hasRecords 결과를 그대로 돌려준다", async () => {
    const spy = vi.fn(async () => ({ ok: true as const, data: { q1: true } }));
    expect(await learningRecords({ hasRecords: spy }).hasRecords(["q1"])).toEqual({ ok: true, data: { q1: true } });
    expect(spy).toHaveBeenCalledWith(["q1"]);
  });
});
