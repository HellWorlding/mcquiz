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

/** 채점은 공유 커널 `@/shared/answer` 에 있다 (learning 도 같은 함수를 쓴다). catalog 공개 API 호환을 위해 다시 내보낸다 */
export { gradeSelection } from "@/shared/answer";
