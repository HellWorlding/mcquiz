/** 모델 단가 (USD / 100만 토큰) */
export type ModelPrice = { inputPer1M: number; outputPer1M: number; /** 캐시 입력 단가. 없으면 캐시도 입력 단가로 센다 */ cachedInputPer1M?: number };

/**
 * 원장에 남길 입력 단가. 원장(authoring.cost_ledger)은 입력·출력 단가만 가지므로
 * 비용 = (입력−캐시)×입력단가 + 캐시×캐시단가 + 출력×출력단가 가 되도록 입력 단가를 가중 평균(6자리)해 기록한다.
 * 캐시가 없거나 캐시 단가를 모르면 입력 단가 그대로.
 */
export function ledgerInputPer1M(usage: { inputTokens: number; cachedInputTokens?: number }, price: ModelPrice): number {
  const input = usage.inputTokens;
  const cached = Math.min(Math.max(usage.cachedInputTokens ?? 0, 0), input);
  if (cached === 0 || input <= 0 || price.cachedInputPer1M === undefined) return price.inputPer1M;
  return Math.round(((input - cached) * price.inputPer1M + cached * price.cachedInputPer1M) / input * 1e6) / 1e6;
}

/**
 * 문항 1개당 토큰 어림. 전부 가정(PRD 11b.8 에 토큰 수치 없음, 결과 약 $0.004~0.0065/문항에 맞춤).
 * 재시도 여유 ×1.3 은 RETRY_MARGIN 으로 반영한다. 실측 뒤 조정.
 */
export const TOKENS_PER_QUESTION = {
  generate: { input: 2500, output: 700 }, // 가정: 원 문항·근거 +1k 포함
  judge: { input: 1500, output: 200 }, // 가정
} as const;
export const RETRY_MARGIN = 1.3; // 가정 (PRD 11b.8)
export const RESERVE_FACTOR = 1.5; // 예약 상한 = 어림 × 1.5

import { failure, type AuthoringFailure } from "./failure";

export type CostEstimate = { generateUsd: number; judgeUsd: number; totalUsd: number; maxUsd: number };

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** 단가(USD/1M 토큰) × 토큰 = 마이크로달러(정수). 마지막에 한 번만 반올림 */
const micro = (tokens: number, pricePer1M: number) => Math.round(tokens * pricePer1M);

export function estimateCost(
  generatePrice: ModelPrice,
  judgePrice: ModelPrice,
  questionCount: number,
  tokens = TOKENS_PER_QUESTION,
): { ok: true; data: CostEstimate } | AuthoringFailure<"invalid_count"> {
  if (!Number.isInteger(questionCount) || questionCount <= 0)
    return failure("invalid_count", "문항 수가 올바르지 않아요");
  const n = questionCount * RETRY_MARGIN;
  const gen = micro(n * tokens.generate.input, generatePrice.inputPer1M) + micro(n * tokens.generate.output, generatePrice.outputPer1M);
  const jud = micro(n * tokens.judge.input, judgePrice.inputPer1M) + micro(n * tokens.judge.output, judgePrice.outputPer1M);
  const total = gen + jud;
  return {
    ok: true,
    data: {
      generateUsd: round6(gen / 1e6),
      judgeUsd: round6(jud / 1e6),
      totalUsd: round6(total / 1e6),
      // 예약 상한은 모자라지 않게 마이크로달러 단위로 올림
      maxUsd: round6(Math.ceil(total * RESERVE_FACTOR) / 1e6),
    },
  };
}
