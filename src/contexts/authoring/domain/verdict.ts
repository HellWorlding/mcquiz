/**
 * 판정 규칙 (UG30, AU51). 검증 응답과 문항 사실로 통과/탈락과 사유 코드를 정한다. 사유 코드는 VERDICT_CODES 하나뿐이다.
 * 판정은 승인이 아니다(AU52): 통과도 검수 대기.
 */
import type { JudgeResponse } from "./judge-response";

/** 검사 순서 그대로. 먼저 걸린 것 하나만 돌려준다 */
export const VERDICT_CODES = [
  "answer_mismatch",
  "not_unique",
  "evidence_mismatch",
  "evidence_unverified",
  "explanation_mismatch",
  "weak_distractors",
  "difficulty_off",
  "passage_independent",
] as const;
export type VerdictCode = (typeof VERDICT_CODES)[number];

export type VerdictInput = { correctIndex: number; targetDifficulty?: 1 | 2 | 3 | 4; hasEvidence: boolean; isPassage: boolean };
export type Verdict = { pass: true } | { pass: false; code: VerdictCode; reason: string };

const MESSAGES: Record<VerdictCode, string> = {
  answer_mismatch: "정답을 가리고 풀었더니 정답과 다른 선지를 골랐습니다",
  not_unique: "정답이 둘 이상일 수 있습니다",
  evidence_mismatch: "근거 자료가 정답을 뒷받침하지 않습니다",
  evidence_unverified: "근거가 있는데 검증 모델이 근거 뒷받침 여부를 판단하지 못했습니다",
  explanation_mismatch: "해설이 정답이나 근거와 맞지 않습니다",
  weak_distractors: "오답 선지가 그럴듯하지 않습니다",
  difficulty_off: "목표 난이도와 차이가 큽니다",
  passage_independent: "지문 없이도 풀 수 있는 문항입니다",
};

export const verdictMessage = (code: VerdictCode): string => MESSAGES[code];

const fail = (code: VerdictCode): Verdict => ({ pass: false, code, reason: MESSAGES[code] });

export function decideVerdict(input: VerdictInput, judge: JudgeResponse): Verdict {
  if (judge.solvedIndex !== input.correctIndex) return fail("answer_mismatch");
  if (!judge.uniqueAnswer) return fail("not_unique");
  if (input.hasEvidence && judge.evidenceSupports === false) return fail("evidence_mismatch");
  // 근거가 있는데 판단이 없으면 통과시키지 않는다(fail-closed). 근거가 없을 때의 null 은 정상
  if (input.hasEvidence && judge.evidenceSupports === null) return fail("evidence_unverified");
  if (!judge.explanationConsistent) return fail("explanation_mismatch");
  if (!judge.distractorsPlausible) return fail("weak_distractors");
  if (input.targetDifficulty !== undefined && !(Math.abs(judge.difficultyEstimate - input.targetDifficulty) <= 1)) return fail("difficulty_off");
  if (input.isPassage && judge.passageDependent === false) return fail("passage_independent");
  return { pass: true };
}
