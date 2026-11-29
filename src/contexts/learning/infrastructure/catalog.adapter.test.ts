import { describe, expect, it } from "vitest";
import { toQuizQuestion, type CatalogQuestionShape } from "./catalog.adapter";

const base: CatalogQuestionShape = {
  id: "q1", subjectId: "s", unitId: null, setId: null, ord: 1, prompt: "p",
  choices: [{ ord: 2, text: "나", explanation: null }, { ord: 1, text: "가", explanation: "해설" }],
  correctChoice: 1, explanation: null, hint: null, topic: null, difficulty: null, trapTypes: [], tags: [], points: null, needsReview: false, sourceQuote: null, sourcePage: null,
};

describe("toQuizQuestion — Catalog 문항 → 풀이 화면 문항", () => {
  it("D-022 본문 형식 format 을 싣는다 (없으면 markdown)", () => {
    expect(toQuizQuestion({ ...base, format: "plain" }).format).toBe("plain");
    expect(toQuizQuestion({ ...base, format: "markdown" }).format).toBe("markdown");
    expect(toQuizQuestion(base).format).toBe("markdown");
  });
  it("선지는 ord 순, 해설은 선지에 붙어 간다 (C2)", () => {
    expect(toQuizQuestion(base).choices).toEqual([{ ord: 1, text: "가", explanation: "해설" }, { ord: 2, text: "나", explanation: null }]);
  });
});
