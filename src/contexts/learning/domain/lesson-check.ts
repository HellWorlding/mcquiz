/** 레슨 개념 확인 풀이 화면용 순수 계산 (학습 모드 15/19). 수료 판정은 DB(finish_check_round)가 하고, 여기는 화면에 보일 점수·다시 풀 문항만 정한다 */
import type { CompletionReason } from "./lesson-progress";

export type CheckAnswer = { selectedOrd: number; correct: boolean };

/** 이번 바퀴에서 푼 순서(order) 중 틀린 문항 id (풀지 않은 문항은 틀린 것으로 세지 않는다) */
export function wrongIds(order: readonly string[], answers: Readonly<Record<string, CheckAnswer>>): string[] {
  return order.filter((id) => answers[id] && !answers[id].correct);
}

export function checkScore(order: readonly string[], answers: Readonly<Record<string, CheckAnswer>>): { correct: number; total: number } {
  return { correct: order.filter((id) => answers[id]?.correct).length, total: order.length };
}

/** 이 바퀴가 레슨의 모든 확인 문항을 푼 것인가 (아니면 틀린 것만 다시 푼 보충) */
export const isFullRound = (order: readonly string[], allIds: readonly string[]): boolean => allIds.length > 0 && allIds.every((id) => order.includes(id));

/** DB 가 돌려주는 알려진 오류 코드 → 문구 키. 모르는 오류(DB 문구 등)는 화면에 내지 않고 일반 문구로 */
const KNOWN = ["lesson_not_found", "invalid_page", "no_check_questions", "not_authenticated"] as const;
export type ProgressErrorKey = `lesson.error.${(typeof KNOWN)[number] | "generic"}`;
export function progressErrorKey(code: string): ProgressErrorKey {
  const c = code === "login_required" ? "not_authenticated" : (KNOWN.find((k) => code === k || code.includes(k)) ?? "generic");
  return `lesson.error.${c}` as ProgressErrorKey;
}

export const completionKey = (reason: CompletionReason | null): `lesson.completed_${CompletionReason}` => `lesson.completed_${reason ?? "read"}`;
