import { describe, expect, it } from "vitest";
import type { JudgeResponse } from "./judge-response";
import { VERDICT_CODES, decideVerdict, verdictMessage, type VerdictInput } from "./verdict";

const input: VerdictInput = { correctIndex: 2, targetDifficulty: 2, hasEvidence: true, isPassage: true };
const good: JudgeResponse = { solvedIndex: 2, uniqueAnswer: true, distractorsPlausible: true, evidenceSupports: true, difficultyEstimate: 2, explanationConsistent: true, passageDependent: true };
const code = (i: VerdictInput, j: Partial<JudgeResponse>) => {
  const v = decideVerdict(i, { ...good, ...j });
  return v.pass ? "pass" : v.code;
};

describe("decideVerdict", () => {
  it("전부 통과", () => expect(decideVerdict(input, good)).toEqual({ pass: true }));
  it("answer_mismatch", () => expect(code(input, { solvedIndex: 0 })).toBe("answer_mismatch"));
  it("not_unique", () => expect(code(input, { uniqueAnswer: false })).toBe("not_unique"));
  it("evidence_mismatch", () => expect(code(input, { evidenceSupports: false })).toBe("evidence_mismatch"));
  it("explanation_mismatch", () => expect(code(input, { explanationConsistent: false })).toBe("explanation_mismatch"));
  it("weak_distractors", () => expect(code(input, { distractorsPlausible: false })).toBe("weak_distractors"));
  it("difficulty_off (차이 2)", () => expect(code(input, { difficultyEstimate: 4 })).toBe("difficulty_off"));
  it("난이도 차이 1 은 통과", () => expect(code(input, { difficultyEstimate: 3 })).toBe("pass"));
  it("passage_independent", () => expect(code(input, { passageDependent: false })).toBe("passage_independent"));
  it("모두 걸리면 answer_mismatch 가 먼저", () =>
    expect(code(input, { solvedIndex: 0, uniqueAnswer: false, evidenceSupports: false, explanationConsistent: false, distractorsPlausible: false, difficultyEstimate: 4, passageDependent: false })).toBe("answer_mismatch"));
  it("정답 일치 뒤에는 not_unique 가 근거보다 먼저", () => expect(code(input, { uniqueAnswer: false, evidenceSupports: false })).toBe("not_unique"));
  it("근거 있는데 null 이면 evidence_unverified (fail-closed)", () => expect(code(input, { evidenceSupports: null })).toBe("evidence_unverified"));
  it("비정상 수치(NaN·음수)는 통과하지 못한다", () => {
    expect(code(input, { solvedIndex: NaN })).toBe("answer_mismatch");
    expect(code(input, { solvedIndex: -1 })).toBe("answer_mismatch");
    expect(code(input, { difficultyEstimate: NaN as never })).toBe("difficulty_off");
    expect(code({ ...input, targetDifficulty: NaN as never }, {})).toBe("difficulty_off");
  });
  it("근거 없음(null)은 통과, hasEvidence=false 면 false 여도 검사 안 함", () => {
    expect(code({ ...input, hasEvidence: false }, { evidenceSupports: null })).toBe("pass");
    expect(code({ ...input, hasEvidence: false }, { evidenceSupports: false })).toBe("pass");
  });
  it("지문형 아니면 passageDependent null·false 모두 통과", () => {
    expect(code({ ...input, isPassage: false }, { passageDependent: null })).toBe("pass");
    expect(code({ ...input, isPassage: false }, { passageDependent: false })).toBe("pass");
  });
  it("지문형인데 passageDependent null 은 통과", () => expect(code(input, { passageDependent: null })).toBe("pass"));
  it("난이도 목표 없으면 검사 안 함", () => expect(code({ ...input, targetDifficulty: undefined }, { difficultyEstimate: 4 })).toBe("pass"));
  it("사유 문구는 모든 코드에 있고 reason 과 같다", () => {
    for (const c of VERDICT_CODES) expect(verdictMessage(c).length).toBeGreaterThan(0);
    expect(decideVerdict(input, { ...good, solvedIndex: 0 })).toEqual({ pass: false, code: "answer_mismatch", reason: verdictMessage("answer_mismatch") });
  });
});
