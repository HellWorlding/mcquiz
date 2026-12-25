import { describe, expect, it } from "vitest";
import { choicesAreSequential, isQuestionFormat, needsReviewOf, parseQuestionFormat, sortChoices, validateQuestion, validateQuestions } from "./question";
import { DEFAULT_QUESTION_FORMAT } from "./types";

const four = ["가", "나", "다", "라"].map((t) => ({ text: t, explanation: null }));

describe("C1 선지 2~10개 · ord 연속 · 정답 범위", () => {
  it("4지선다·5지선다는 통과하고 값을 다듬는다", () => {
    const r = validateQuestion({ prompt: " 질문? ", choices: four, correct: 2, explanation: " ", hint: "힌트 " });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.prompt).toBe("질문?");
      expect(r.value.explanation).toBeNull();
      expect(r.value.hint).toBe("힌트");
    }
    expect(validateQuestion({ prompt: "q", choices: [...four, { text: "마", explanation: null }], correct: 5 }).ok).toBe(true);
  });
  it("선지 2~10개는 통과, 1개·11개는 거부 (캡틴 지시 2026-12-25)", () => {
    const n = (k: number) => Array.from({ length: k }, (_, i) => ({ text: `선지${i + 1}`, explanation: null }));
    for (const k of [2, 3, 6, 10]) expect(validateQuestion({ prompt: "q", choices: n(k), correct: k }).ok).toBe(true);
    const one = validateQuestion({ prompt: "q", choices: n(1), correct: 1 });
    expect(one.ok).toBe(false);
    if (!one.ok) expect(one.reasons).toEqual(["선지가 1개 (2~10개여야 함)"]);
    expect(validateQuestion({ prompt: "q", choices: n(11), correct: 1 }).ok).toBe(false);
  });
  it("정답은 1..n 또는 null(검토 필요)", () => {
    expect(validateQuestion({ prompt: "q", choices: four, correct: null }).ok).toBe(true);
    expect(validateQuestion({ prompt: "q", choices: four, correct: 0 }).ok).toBe(false);
    expect(validateQuestion({ prompt: "q", choices: four, correct: 5 }).ok).toBe(false);
  });
  it("정답 목록: 복수 정답 통과, 빈 목록 = 정답 없음, 범위 밖·겹침·전부 정답·정답수 불일치·파일 오류는 거부", () => {
    const reasons = (correct: number[], extra = {}) => {
      const r = validateQuestion({ prompt: "q", choices: four, correct, ...extra });
      return r.ok ? [] : r.reasons;
    };
    expect([reasons([1, 3]), reasons([]), reasons([2], { answerCount: 1 })]).toEqual([[], [], []]);
    expect(reasons([1, 5])).toEqual(["정답 번호 5 가 선지 범위를 벗어남"]);
    expect(reasons([2, 2])).toEqual(["정답 번호가 겹침 (2, 2)"]);
    expect(reasons([1, 2, 3, 4])).toEqual(["선지 전부가 정답 (정답은 선지 수보다 적어야 함)"]);
    expect(reasons([1, 3], { answerCount: 3, errors: ["파일 오류"] })).toEqual(["정답수 3 와 정답 표시 2개가 다름", "파일 오류"]);
    expect([needsReviewOf({ correct: [] }), needsReviewOf({ correct: [1, 3] })]).toEqual([true, false]);
  });
  it("빈 선지·빈 질문·플레이스홀더 선지는 거부하고 이유를 모은다", () => {
    const r = validateQuestion({ prompt: "", choices: [...four.slice(0, 3), { text: "(선지 없음)", explanation: null }], correct: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons).toEqual(["질문이 비어 있음", "빈 선지가 있음"]);
  });
  it("validateQuestions 는 통과/실패를 index 와 함께 나눈다", () => {
    const { valid, failed } = validateQuestions([
      { prompt: "a", choices: four, correct: 1 },
      { prompt: "", choices: four, correct: 1 },
    ]);
    expect(valid).toHaveLength(1);
    expect(failed).toEqual([{ index: 1, prompt: "(질문 없음)", reason: "질문이 비어 있음" }]);
  });
  it("ord 연속 검사와 정렬 — 해설은 선지에 붙어 함께 움직인다 (C2)", () => {
    const shuffled = [
      { ord: 3, text: "다", explanation: "다 해설" },
      { ord: 1, text: "가", explanation: null },
      { ord: 2, text: "나", explanation: "나 해설" },
      { ord: 4, text: "라", explanation: null },
    ];
    expect(choicesAreSequential(shuffled)).toBe(false);
    const sorted = sortChoices(shuffled);
    expect(choicesAreSequential(sorted)).toBe(true);
    expect(sorted[2]).toEqual({ ord: 3, text: "다", explanation: "다 해설" });
  });
});

describe("M6 검토 필요(needs_review) 저장값", () => {
  it("정답이 없으면 항상 true, 정답이 있으면 파일의 needs_review: true 일 때만 true", () => {
    expect(needsReviewOf({ correct: null })).toBe(true);
    expect(needsReviewOf({ correct: null, needsReview: false })).toBe(true);
    expect(needsReviewOf({ correct: 2, needsReview: true })).toBe(true);
    expect(needsReviewOf({ correct: 2, needsReview: false })).toBe(false);
    expect(needsReviewOf({ correct: 2 })).toBe(false);
  });
});

describe("C8 본문 형식", () => {
  it("없으면 markdown, markdown·plain 은 그대로 (대소문자·공백 무시), 그 밖은 invalid", () => {
    expect(parseQuestionFormat(undefined)).toEqual({ ok: true, value: "markdown" });
    expect(parseQuestionFormat(null)).toEqual({ ok: true, value: "markdown" });
    expect(parseQuestionFormat("")).toEqual({ ok: true, value: "markdown" });
    expect(parseQuestionFormat("plain")).toEqual({ ok: true, value: "plain" });
    expect(parseQuestionFormat(" MARKDOWN ")).toEqual({ ok: true, value: "markdown" });
    expect(parseQuestionFormat("html").ok).toBe(false);
    expect(parseQuestionFormat(1).ok).toBe(false);
    expect(DEFAULT_QUESTION_FORMAT).toBe("markdown");
    expect(isQuestionFormat("plain")).toBe(true);
    expect(isQuestionFormat("Plain")).toBe(false);
  });
});
