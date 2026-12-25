/**
 * 모의고사 응시 화면의 선지 고르기 (복수 정답 11/12, 순수). 채점은 하지 않는다 — 제출 때 DB(exam_finalize)가 한다(MA15).
 * - 고른 선지를 다시 누르면 해제(토글)
 * - 정답 수가 1 이하(단일 정답·정답 미지정)면 다른 선지를 누를 때 바꿔 고른다(지금 동작)
 * - 정답 수가 n(≥2)이면 n 개까지 더한다. n 개가 찬 상태에서 다른 선지를 누르면 바꾸지 않고 { full } — 화면이 안내한다
 */
export function toggleExamPick(current: readonly number[], ord: number, answerCount: number): { ords: number[] } | { full: true } {
  if (current.includes(ord)) return { ords: current.filter((o) => o !== ord) };
  if (answerCount <= 1) return { ords: [ord] };
  if (current.length >= answerCount) return { full: true };
  return { ords: [...current, ord].sort((a, b) => a - b) };
}
