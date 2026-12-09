import { describe, expect, it } from "vitest";
import { parseJudgeResponse } from "./judge-response";

const base = { solvedIndex: 1, uniqueAnswer: true, distractorsPlausible: true, evidenceSupports: null, difficultyEstimate: 2, explanationConsistent: true, passageDependent: null };

describe("parseJudgeResponse", () => {
  it("올바른 응답(null 허용)", () => {
    const r = parseJudgeResponse({ ...base, notes: "ok" });
    expect(r.ok).toBe(true);
  });
  it.each([-1, 5, 1.5])("범위 밖 solvedIndex %s", (v) => {
    expect(parseJudgeResponse({ ...base, solvedIndex: v }).ok).toBe(false);
  });
  it.each([0, 5])("범위 밖 difficultyEstimate %s", (v) => {
    expect(parseJudgeResponse({ ...base, difficultyEstimate: v }).ok).toBe(false);
  });
  it("notes 500자 허용, 501자 거부", () => {
    expect(parseJudgeResponse({ ...base, notes: "가".repeat(500) }).ok).toBe(true);
    expect(parseJudgeResponse({ ...base, notes: "가".repeat(501) }).ok).toBe(false);
  });
  it("필드 누락·객체 아님은 오류 문장", () => {
    const r = parseJudgeResponse({ ...base, uniqueAnswer: undefined });
    expect(r.ok).toBe(false);
    expect(parseJudgeResponse("x").ok).toBe(false);
  });
});
