import type { MsgKey } from "@/shared/i18n/messages";
import { MAX_VARIANTS_PER_REQUEST } from "../domain/variant-request";
import type { CreateVariantsResult } from "../application/create-variants";

/** 액션이 돌려주는 결과. unavailable = 이 서버에서 변형 만들기가 꺼져 있음 */
export type VariantActionResult = CreateVariantsResult | { ok: false; code: "unavailable"; error: string };

/** 개수 시트에서 고를 수 있는 문항당 개수: 문항 수 × 개수 ≤ 요청 상한 (한도 계산은 서버가 한다) */
export function countOptions(questionCount: number): number[] {
  if (questionCount < 1) return [];
  const max = Math.floor(MAX_VARIANTS_PER_REQUEST / questionCount);
  return Array.from({ length: max }, (_, i) => i + 1);
}

const FAILURE_KEYS: Record<string, MsgKey> = {
  breaker: "authoring.variant.err.breaker",
  global_cap: "authoring.variant.err.global_cap",
  user_cap: "authoring.variant.err.user_cap",
  daily_cap: "authoring.variant.err.daily_cap",
  concurrent: "authoring.variant.err.concurrent",
  in_progress: "authoring.variant.err.in_progress",
  time_budget: "authoring.variant.err.time_budget",
  guest: "authoring.variant.err.guest",
  base_is_personal: "authoring.variant.err.base_is_personal",
  unavailable: "authoring.variant.err.unavailable",
};

/** 실패 코드 → 문구 키. 모르는 코드는 일반 문구 (서버 문장은 보이지 않는다) */
export function failureKey(code: string | undefined): MsgKey {
  return (code && FAILURE_KEYS[code]) || "authoring.variant.err.generic";
}

const REASON_KEYS: Record<string, MsgKey> = {
  same_prompt_as_parent: "authoring.variant.reason.duplicate",
  same_answer_as_parent: "authoring.variant.reason.duplicate",
  same_prompt_in_subject: "authoring.variant.reason.duplicate",
  answer_mismatch: "authoring.variant.reason.check",
  not_unique: "authoring.variant.reason.check",
  evidence_mismatch: "authoring.variant.reason.check",
  evidence_unverified: "authoring.variant.reason.check",
  time_budget: "authoring.variant.reason.time",
  not_started: "authoring.variant.reason.time",
};

/** 못 만든 칸의 사유 코드 → 문구 키 */
export function reasonKey(code: string | undefined): MsgKey {
  return (code && REASON_KEYS[code]) || "authoring.variant.reason.other";
}

export type VariantSummary = { added: number; failed: number; questionIds: string[]; reasons: { key: MsgKey; n: number }[] };

/** 성공 결과를 화면 요약으로: 추가 수·못 만든 수·사유별 개수·풀 문항 id */
export function summarize(out: { slots: { questionId?: string; reasonCode?: string }[] }): VariantSummary {
  const questionIds = out.slots.flatMap((s) => (s.questionId ? [s.questionId] : []));
  const counts = new Map<MsgKey, number>();
  for (const s of out.slots) {
    if (s.questionId) continue;
    const k = reasonKey(s.reasonCode);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return { added: questionIds.length, failed: out.slots.length - questionIds.length, questionIds, reasons: [...counts].map(([key, n]) => ({ key, n })) };
}
