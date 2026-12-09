import { describe, expect, it } from "vitest";
import { fromPersonalAddJson, toPersonalItemJson } from "./personal.repo";

describe("개인 문항 변환 (조각 13)", () => {
  it("parentQuestionId 는 parent_question_id 로, 없는 값은 null 로 보낸다", () => {
    expect(toPersonalItemJson({ prompt: "질문", choices: [{ text: "a" }, { text: "b", explanation: "해설" }, { text: "c" }, { text: "d" }], correct: 2, difficulty: 3, parentQuestionId: "00000000-0000-0000-0000-000000000001" })).toEqual({
      prompt: "질문",
      choices: [{ text: "a", explanation: null }, { text: "b", explanation: "해설" }, { text: "c", explanation: null }, { text: "d", explanation: null }],
      correct: 2,
      explanation: null,
      hint: null,
      difficulty: 3,
      tags: null,
      format: null,
      parent_question_id: "00000000-0000-0000-0000-000000000001",
    });
  });

  it("반환 jsonb 를 camelCase 로 읽고, 모양이 다르면 null", () => {
    expect(fromPersonalAddJson({ set_id: "s", inserted: ["q1"], skipped: [{ index: 1, reason: "invalid", field: "prompt" }, { index: 2, reason: "duplicate_prompt" }] })).toEqual({
      setId: "s",
      inserted: ["q1"],
      skipped: [{ index: 1, reason: "invalid", field: "prompt" }, { index: 2, reason: "duplicate_prompt" }],
    });
    expect(fromPersonalAddJson(null)).toBeNull();
    expect(fromPersonalAddJson({ set_id: 1, inserted: [], skipped: [] })).toBeNull();
  });
});
