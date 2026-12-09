import { describe, expect, it } from "vitest";
import type { AssembledQuestion } from "./assemble";
import { toPersonalQuestionInput } from "./personal-input";

const base: AssembledQuestion = {
  no: 1, unitPath: null, prompt: "문항", choices: [{ text: "A", explanation: "a" }, { text: "B", explanation: null }], correct: 2,
  explanation: null, difficulty: "hard", tags: [], hint: null, parentQuestionId: "q1", evidenceChunkIds: [], conceptKey: null,
};

describe("toPersonalQuestionInput", () => {
  it("난이도 이름은 1~4 정수, 정답은 1부터, 부모 id 전달", () => {
    const r = toPersonalQuestionInput(base);
    expect(r).toMatchObject({ difficulty: 3, correct: 2, parentQuestionId: "q1" });
    expect(["easy", "medium", "hard", "very_hard"].map((d) => toPersonalQuestionInput({ ...base, difficulty: d as "easy" }).difficulty)).toEqual([1, 2, 3, 4]);
  });
  it("null 해설·힌트·빈 태그는 생략, 선지 해설은 선지에 붙은 채", () => {
    const r = toPersonalQuestionInput(base);
    expect(r).not.toHaveProperty("explanation");
    expect(r).not.toHaveProperty("hint");
    expect(r).not.toHaveProperty("tags");
    expect(r.choices).toEqual([{ text: "A", explanation: "a" }, { text: "B" }]);
  });
  it("해설·힌트·태그가 있으면 그대로", () => {
    expect(toPersonalQuestionInput({ ...base, explanation: "해", hint: "힌", tags: ["지문A"] })).toMatchObject({ explanation: "해", hint: "힌", tags: ["지문A"] });
  });
});
