import { describe, expect, it } from "vitest";
import { isDuplicateVariant } from "./variant-dedupe";

const parent = { prompt: "Which is a Prime number?", correctChoiceText: "Seven" };
const cand = { prompt: "다음 중 소수는?", correctChoiceText: "11" };

describe("isDuplicateVariant", () => {
  it("다르면 통과", () => expect(isDuplicateVariant(cand, parent, [{ prompt: "다음 중 짝수는?" }])).toEqual({ duplicate: false }));
  it("same_prompt_as_parent", () => expect(isDuplicateVariant({ ...cand, prompt: parent.prompt }, parent, [])).toEqual({ duplicate: true, code: "same_prompt_as_parent" }));
  it("same_answer_as_parent", () => expect(isDuplicateVariant({ ...cand, correctChoiceText: "seven" }, parent, [])).toEqual({ duplicate: true, code: "same_answer_as_parent" }));
  it("same_prompt_in_subject", () => expect(isDuplicateVariant(cand, parent, [{ prompt: "다음 중 소수는?" }])).toEqual({ duplicate: true, code: "same_prompt_in_subject" }));
  it("전각·제로폭·대소문자 변형도 같은 것", () => {
    expect(isDuplicateVariant({ ...cand, prompt: "ＷＨＩＣＨ is a pri​me   number?" }, parent, [])).toEqual({ duplicate: true, code: "same_prompt_as_parent" });
    expect(isDuplicateVariant({ ...cand, correctChoiceText: "ＳＥＶＥ​Ｎ" }, parent, [])).toEqual({ duplicate: true, code: "same_answer_as_parent" });
    expect(isDuplicateVariant(cand, parent, [{ prompt: "다음​ 중  소수는？" }])).toEqual({ duplicate: true, code: "same_prompt_in_subject" });
  });
  it("비슷하지만 다른 질문문은 통과", () => expect(isDuplicateVariant({ ...cand, prompt: "다음 중 소수가 아닌 것은?" }, parent, [{ prompt: "다음 중 소수는?" }])).toEqual({ duplicate: false }));
});
