import { describe, expect, it } from "vitest";
import { examQuestionView } from "../domain/mock-exam";
import { hashString, shuffled } from "../domain/shuffle";
import { catalogQuestions, toQuizQuestion, type CatalogApiSubset, type CatalogQuestionShape } from "./catalog.adapter";

/** 복수 정답 문항: ord 1·3 이 정답 (correctChoice 호환값은 null, MA9) */
const multi: CatalogQuestionShape = {
  id: "q-multi", subjectId: "s", unitId: null, setId: null, ord: 1, prompt: "모두 고르시오",
  choices: [
    { ord: 4, text: "라", explanation: null, isCorrect: false },
    { ord: 1, text: "가", explanation: "해설 가", isCorrect: true },
    { ord: 3, text: "다", explanation: "해설 다", isCorrect: true },
    { ord: 2, text: "나", explanation: null, isCorrect: false },
  ],
  correctChoice: null, explanation: null, hint: null, topic: null, difficulty: null, trapTypes: [], tags: [], points: null, needsReview: false, sourceQuote: null, sourcePage: null,
};

describe("toQuizQuestion — 선지 정답 표시를 실어 넘긴다 (복수 정답)", () => {
  it("선지마다 is_correct 가 실리고, 해설과 같은 선지 객체에 있다", () => {
    expect(toQuizQuestion(multi).choices).toEqual([
      { ord: 1, text: "가", explanation: "해설 가", is_correct: true },
      { ord: 2, text: "나", explanation: null, is_correct: false },
      { ord: 3, text: "다", explanation: "해설 다", is_correct: true },
      { ord: 4, text: "라", explanation: null, is_correct: false },
    ]);
    expect(toQuizQuestion(multi).correct_choice).toBeNull();
  });
  it("정답 표시가 없는 선지는 is_correct 키를 만들지 않는다(옛 모양 그대로)", () => {
    const old = { ...multi, choices: multi.choices.map(({ ord, text, explanation }) => ({ ord, text, explanation })), correctChoice: 1 };
    expect(toQuizQuestion(old).choices.every((c) => !("is_correct" in c))).toBe(true);
  });
  it("풀이 화면처럼 선지를 섞어도 정답 표시·해설이 선지와 함께 이동한다 (MA19)", () => {
    const q = toQuizQuestion(multi);
    const s = shuffled(q.choices, hashString(q.id) ^ 7);
    expect(s.filter((c) => c.is_correct).map((c) => [c.ord, c.text, c.explanation]).sort()).toEqual([[1, "가", "해설 가"], [3, "다", "해설 다"]]);
  });
});

describe("응시 중 시험지에는 정답 표시가 없다 (MA17)", () => {
  it("examQuestionView 의 선지에 is_correct 가 없다", () => {
    const v = examQuestionView(toQuizQuestion(multi));
    expect(v.choices).toEqual([{ ord: 1, text: "가" }, { ord: 2, text: "나" }, { ord: 3, text: "다" }, { ord: 4, text: "라" }]);
    expect(v.choices.some((c) => "is_correct" in c)).toBe(false);
    expect(JSON.stringify(v)).not.toContain("is_correct");
  });
  it("examQuestionsByIds 도 정답 표시를 싣지 않는다", async () => {
    const port = catalogQuestions({ questionsByIds: async () => [multi] } as unknown as CatalogApiSubset);
    const [v] = await port.examQuestionsByIds(["q-multi"]);
    expect(JSON.stringify(v)).not.toMatch(/is_correct|isCorrect|correct_choice/);
  });
});
