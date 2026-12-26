import { describe, expect, it } from "vitest";
import { admin, fakeDeps, unit, user } from "./fakes.test-util";
import { lessonCheckIds, printQuestionsByIds, questionIds, questionsByIds, searchQuestions, updateChoice, updateQuestion } from "./questions";
import type { Question } from "../domain/types";

const q = (id: string, unitId: string | null, setId: string, ord: number): Question => ({
  id, subjectId: "s", unitId, setId, kind: "normal", lessonId: null, ord, prompt: `질문 ${id}`, choices: [{ ord: 1, text: "가", explanation: null }, { ord: 2, text: "나", explanation: "나 해설" }, { ord: 3, text: "다", explanation: null }, { ord: 4, text: "라", explanation: null }],
  correctChoice: 2, explanation: "해설", hint: null, topic: null, difficulty: null, trapTypes: [], tags: [], points: null, needsReview: false, unitConfidence: 1, sourceQuote: null, sourcePage: null, format: "markdown",
});
const units = [unit("top", "s", null, 1, "T"), unit("a", "s", "top", 1, "A"), unit("b", "s", "top", 2, "B")];
const questions = [q("q3", "b", "set1", 3), q("q1", "a", "set1", 1), q("q2", "a", "set2", 1), q("q4", null, "set2", 2)];

describe("questions use cases", () => {
  it("questionIds: 세트는 번호 순, 과목은 세트→번호 순, 단원은 선택 순서(하위 포함), ids 는 그대로", async () => {
    const f = fakeDeps(user, { units, questions });
    expect(await questionIds(f.deps, { kind: "set", setId: "set1" })).toEqual(["q1", "q3"]);
    expect(await questionIds(f.deps, { kind: "subject", subjectId: "s" })).toEqual(["q1", "q3", "q2", "q4"]);
    expect(await questionIds(f.deps, { kind: "units", subjectId: "s", unitIds: ["b", "a"] })).toEqual(["q3", "q1", "q2"]);
    expect(await questionIds(f.deps, { kind: "units", subjectId: "s", unitIds: ["top"] })).toEqual(["q1", "q2", "q3"]);
    expect(await questionIds(f.deps, { kind: "units", subjectId: "s", unitIds: [] })).toEqual([]);
    // 하위를 펼쳐 넘긴 목록은 넘긴 순서를 따른다 (subtree 반환 순서에 기대지 않는다)
    expect(await questionIds(f.deps, { kind: "units", subjectId: "s", unitIds: ["top", "b", "a"] })).toEqual(["q3", "q1", "q2"]);
    expect(await questionIds(f.deps, { kind: "ids", ids: ["q4", "q1"] })).toEqual(["q4", "q1"]);
  });
  it("lessonCheckIds: 그 레슨의 개념 확인 문항만 번호 순으로 (보통 문항·다른 레슨 제외)", async () => {
    const c = (id: string, lessonId: string, ord: number): Question => ({ ...q(id, "a", "x", ord), setId: null, kind: "check", lessonId });
    const f = fakeDeps(user, { units, questions: [...questions, c("c2", "l1", 2), c("c1", "l1", 1), c("d1", "l2", 1)] });
    expect(await lessonCheckIds(f.deps, "l1")).toEqual(["c1", "c2"]);
    expect(await lessonCheckIds(f.deps, "l9")).toEqual([]);
  });
  it("개념 확인 문항은 기본으로 빠지고 includeCheck 일 때만 들어간다 (과목·단원·묶음·검색). ids 는 그대로", async () => {
    const check: Question = { ...q("c1", "a", "x", 1), setId: null, kind: "check", lessonId: "l1" };
    const f = fakeDeps(user, { units, questions: [...questions, check], collections: [{ id: "col", subjectId: "s", parentId: null, title: "묶음", sort: 0, scope: "private", createdBy: "u" }] });
    await f.deps.collections.addItems("col", ["q1", "c1"]);
    expect(await questionIds(f.deps, { kind: "subject", subjectId: "s" })).not.toContain("c1");
    expect(await questionIds(f.deps, { kind: "subject", subjectId: "s", includeCheck: true })).toContain("c1");
    expect(await questionIds(f.deps, { kind: "units", subjectId: "s", unitIds: ["a"] })).toEqual(["q1", "q2"]);
    expect((await questionIds(f.deps, { kind: "units", subjectId: "s", unitIds: ["a"], includeCheck: true })).sort()).toEqual(["c1", "q1", "q2"]);
    expect(await questionIds(f.deps, { kind: "collection", collectionId: "col" })).toEqual(["q1"]);
    expect(await questionIds(f.deps, { kind: "collection", collectionId: "col", includeCheck: true })).toEqual(["q1", "c1"]);
    expect(await questionIds(f.deps, { kind: "ids", ids: ["c1"] })).toEqual(["c1"]);
    expect(await searchQuestions(f.deps, "s", "c1")).toEqual([]);
  });
  it("questionsByIds 는 요청 순서를 지키고 선지를 포함한다", async () => {
    const f = fakeDeps(user, { questions });
    const r = await questionsByIds(f.deps, ["q4", "q1"]);
    expect(r.map((x) => x.id)).toEqual(["q4", "q1"]);
    expect(r[1].choices[1]).toEqual({ ord: 2, text: "나", explanation: "나 해설" });
    expect(await questionsByIds(f.deps, [])).toEqual([]);
  });
  it("questionsByIds 는 200개씩 나눠 동시에 최대 4조각만 읽고, 늦게 온 조각이 있어도 요청 순서를 지킨다", async () => {
    const many = Array.from({ length: 1001 }, (_, i) => q(`m${i}`, "a", "set1", i));
    const f = fakeDeps(user, { questions: many });
    const real = f.deps.questions.byIds.bind(f.deps.questions);
    const sizes: number[] = [];
    let running = 0;
    let peak = 0;
    f.deps.questions.byIds = async (ids) => {
      sizes.push(ids.length);
      running++;
      peak = Math.max(peak, running);
      // 앞 조각일수록 늦게 끝나게 해 순서 복원을 확인한다
      await new Promise((r) => setTimeout(r, 10 - sizes.length));
      running--;
      return real(ids);
    };
    const want = [...many].reverse().map((x) => x.id);
    const r = await questionsByIds(f.deps, want);
    expect(r.map((x) => x.id)).toEqual(want);
    expect(sizes).toEqual([200, 200, 200, 200, 200, 1]);
    expect(peak).toBe(4);
  });
  it("printQuestionsByIds 도 200개씩 나눠 동시에 최대 4조각만 읽고, 늦게 온 조각이 있어도 요청 순서를 지킨다", async () => {
    const many = Array.from({ length: 1001 }, (_, i) => q(`p${i}`, "a", "set1", i));
    const f = fakeDeps(user, { questions: many });
    const real = f.deps.questions.printRowsByIds.bind(f.deps.questions);
    const sizes: number[] = [];
    let running = 0;
    let peak = 0;
    f.deps.questions.printRowsByIds = async (ids) => {
      sizes.push(ids.length);
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 10 - sizes.length));
      running--;
      return real(ids);
    };
    const want = [...many].reverse().map((x) => x.id);
    const r = await printQuestionsByIds(f.deps, want);
    expect(r.map((x) => x.id)).toEqual(want);
    expect(sizes).toEqual([200, 200, 200, 200, 200, 1]);
    expect(peak).toBe(4);
    expect(await printQuestionsByIds(f.deps, [])).toEqual([]);
  });
  it("searchQuestions 는 빈 질의면 빈 결과", async () => {
    const f = fakeDeps(user, { questions });
    expect(await searchQuestions(f.deps, "s", "  ")).toEqual([]);
    expect((await searchQuestions(f.deps, "s", "q1")).map((x) => x.id)).toEqual(["q1"]);
  });
  it("updateQuestion/updateChoice 는 관리자만, 단원 변경 시 신뢰도 1, 정답 없음이면 needsReview", async () => {
    expect((await updateQuestion(fakeDeps(user, { questions }).deps, { id: "q1", prompt: "x" })).ok).toBe(false);
    const f = fakeDeps(admin, { questions });
    await updateQuestion(f.deps, { id: "q1", prompt: " 새 질문 ", unitId: "b", correctChoice: null, explanation: " ", tags: ["t"] });
    expect(f.questions.find((x) => x.id === "q1")).toMatchObject({ prompt: "새 질문", unitId: "b", unitConfidence: 1, correctChoice: null, needsReview: true, explanation: null, tags: ["t"] });
    await updateQuestion(f.deps, { id: "q1", unitId: null });
    expect(f.questions.find((x) => x.id === "q1")).toMatchObject({ unitId: null, unitConfidence: null });
    await updateChoice(f.deps, "q1", 2, { text: " 나2 ", explanation: "" });
    expect(f.questions.find((x) => x.id === "q1")!.choices[1]).toEqual({ ord: 2, text: "나2", explanation: null });
  });
  it("C8 updateQuestion: format 을 plain ↔ markdown 으로 바꾼다, 모르는 값은 err", async () => {
    const f = fakeDeps(admin, { questions });
    expect(await updateQuestion(f.deps, { id: "q1", format: "plain" })).toEqual({ ok: true, data: undefined });
    expect(f.questions.find((x) => x.id === "q1")!.format).toBe("plain");
    expect((await updateQuestion(f.deps, { id: "q1", format: "html" as never })).ok).toBe(false);
    expect(f.questions.find((x) => x.id === "q1")!.format).toBe("plain");
    await updateQuestion(f.deps, { id: "q1", format: "markdown" });
    expect(f.questions.find((x) => x.id === "q1")!.format).toBe("markdown");
    expect((await updateQuestion(fakeDeps(user, { questions }).deps, { id: "q1", format: "plain" })).ok).toBe(false);
  });
});
