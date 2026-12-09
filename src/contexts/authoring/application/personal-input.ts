import { difficultyToDoc } from "@/contexts/catalog";
import type { AssembledQuestion } from "./assemble";
import type { PersonalQuestionInput } from "./ports";

/** 조립된 문항 → 개인 과목 저장 입력. 정답 0-based→1-based 는 이미 assemble 이 correct 로 했으므로 그대로, 난이도 이름→1~4 정수, null → 생략 */
export function toPersonalQuestionInput(q: AssembledQuestion): PersonalQuestionInput {
  const choices = q.choices.map((c) => ({ text: c.text, ...(c.explanation ? { explanation: c.explanation } : {}) }));
  return {
    prompt: q.prompt,
    choices,
    correct: q.correct ?? 0,
    ...(q.explanation ? { explanation: q.explanation } : {}),
    ...(q.hint ? { hint: q.hint } : {}),
    difficulty: (q.difficulty ? difficultyToDoc(q.difficulty) : 2) as 1 | 2 | 3 | 4,
    ...(q.tags.length ? { tags: q.tags } : {}),
    ...(q.format ? { format: q.format as "markdown" | "plain" } : {}),
    parentQuestionId: q.parentQuestionId,
  };
}
