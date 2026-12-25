import type { Choice } from "./types";

/**
 * 정답 계산 (복수 정답, PRD-multi-answer §3). 정답은 선지의 isCorrect 로만 정한다 — 번호로 연결하지 않는다(MA19).
 * 정답 수·복수 여부는 저장하지 않고 여기서 계산한다(MA3).
 */
type Marked = Pick<Choice, "ord" | "isCorrect">;

/** 정답 선지 ord 집합 (오름차순, 중복 없음). 정답이 없으면 빈 배열 (MA2) */
export function correctOrds(choices: readonly Marked[]): number[] {
  return [...new Set(choices.filter((c) => c.isCorrect === true).map((c) => c.ord))].sort((a, b) => a - b);
}

/** 정답 수 (MA2). 0 이면 정답 없음 */
export function correctCount(choices: readonly Marked[]): number {
  return correctOrds(choices).length;
}

/** 복수 정답 문항: 정답 수 ≥ 2 */
export function isMultiAnswer(choices: readonly Marked[]): boolean {
  return correctCount(choices) >= 2;
}

/**
 * 전환 기간 호환값 (MA9): 정답이 1개면 그 ord, 0개·2개 이상이면 null.
 * 옛 `correctChoice` 를 쓰는 호출처가 그대로 돌도록 계산해 채운다(정리 조각 12 에서 걷어낼 대상).
 */
export function singleCorrectOrd(choices: readonly Marked[]): number | null {
  const ords = correctOrds(choices);
  return ords.length === 1 ? ords[0] : null;
}

/** 반입 초안의 정답 표기(번호 하나 · 번호 목록 · 없음)를 정답 ord 목록으로. 순서·중복은 그대로 둔다(검사는 validateQuestion) */
export function answerList(correct: number | readonly number[] | null | undefined): number[] {
  return correct == null ? [] : typeof correct === "number" ? [correct] : [...correct];
}

/** 반입 검사 보고 줄: "복수 정답 n문항(2개 x · 3개 y)". 복수 정답 문항이 없으면 null */
export function multiAnswerSummary(questions: readonly { correct: number | readonly number[] | null }[]): string | null {
  const by = new Map<number, number>();
  for (const q of questions) {
    const k = new Set(answerList(q.correct)).size;
    if (k >= 2) by.set(k, (by.get(k) ?? 0) + 1);
  }
  if (!by.size) return null;
  const parts = [...by].sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k}개 ${n}`);
  return `복수 정답 ${[...by.values()].reduce((a, b) => a + b, 0)}문항(${parts.join(" · ")})`;
}

/** 채점은 공유 커널 `@/shared/answer` 에 있다 (learning 도 같은 함수를 쓴다). catalog 공개 API 호환을 위해 다시 내보낸다 */
export { gradeSelection } from "@/shared/answer";
