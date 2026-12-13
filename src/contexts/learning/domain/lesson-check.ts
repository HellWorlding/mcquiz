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

/** 풀이 저장 한 건. promise 는 저장 결과(성공 true) — 실패해도 거부하지 않고 false 로 끝난다 */
export type PendingSave<P> = { payload: P; promise: Promise<boolean> };

/**
 * 바퀴를 마치기 전에 풀이 저장을 모두 확인한다. 실패한 저장은 한 번 다시 보내 보고, 그래도 실패한 것이 있으면 false —
 * 호출한 쪽은 완료 요청을 보내지 않고 오류를 보여야 한다 (저장 안 된 풀이를 두고 바퀴를 세지 않는다).
 * 성공한 저장은 맵에서 지운다. 실패한 것은 남아 다음 시도에서 다시 보낸다
 */
export async function settleSaves<P>(saves: Map<string, PendingSave<P>>, resend: (payload: P) => Promise<boolean>): Promise<boolean> {
  let allOk = true;
  for (const [id, entry] of [...saves]) {
    let ok = await entry.promise;
    if (!ok) {
      entry.promise = resend(entry.payload);
      ok = await entry.promise;
    }
    if (ok) saves.delete(id);
    else allOk = false;
  }
  return allOk;
}
