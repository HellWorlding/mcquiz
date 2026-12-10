import type { ModelPrice } from "../domain/cost";
import type { AuthoringModels } from "../application/ports";
import { err, ok, type Result } from "@/shared/result";

/** 모델 한 개의 단가 (USD / 100만 토큰). 캐시 입력 단가는 원장 스냅샷용으로 함께 적는다 */
export type ModelPriceEntry = ModelPrice & { cachedInputPer1M: number };

/**
 * 모델 이름 → 단가 표 (PRD 11b 955행: 최소판은 코드 상수 + 원장 스냅샷).
 * 표에 없는 모델은 접수 자체를 막는다(price_unknown) — 가격을 모르면 만들지 않는다.
 * 출처: https://developers.openai.com/api/docs/pricing (Standard, 2026-12-10)
 * gpt-6.1-terra 는 입력 272K 토큰 초과 구간이 더 비싸다(입력 2.00 / 캐시 0.10 / 출력 7.50). 이 앱의 호출은 입력이 수천 토큰이라
 * 구간을 두지 않고 기본 구간 값만 적는다. 긴 컨텍스트를 쓰게 되면 구간 단가를 도입한다.
 */
export const MODEL_PRICES: Readonly<Record<string, ModelPriceEntry>> = {
  "gpt-6.1-terra": { inputPer1M: 1.0, cachedInputPer1M: 0.05, outputPer1M: 5.0 },
};

const valid = (e: ModelPriceEntry | undefined): e is ModelPriceEntry =>
  !!e && [e.inputPer1M, e.outputPer1M, e.cachedInputPer1M].every((n) => Number.isFinite(n) && n >= 0) && e.inputPer1M > 0 && e.outputPer1M > 0;

/** 단가 조회. 표에 없거나 값이 올바르지 않으면 err("price_unknown") */
export function priceOf(model: string, table: Readonly<Record<string, ModelPriceEntry>> = MODEL_PRICES): Result<ModelPriceEntry> {
  const e = Object.hasOwn(table, model) ? table[model] : undefined;
  return valid(e) ? ok(e) : err("price_unknown");
}

/** 생성·검증 모델의 단가. 하나라도 모르면 err("price_unknown") */
export function resolvePrices(models: AuthoringModels, table: Readonly<Record<string, ModelPriceEntry>> = MODEL_PRICES): Result<{ generate: ModelPrice; judge: ModelPrice }> {
  const g = priceOf(models.generate, table);
  const j = priceOf(models.judge, table);
  if (!g.ok || !j.ok) return err("price_unknown");
  return ok({ generate: { inputPer1M: g.data.inputPer1M, outputPer1M: g.data.outputPer1M }, judge: { inputPer1M: j.data.inputPer1M, outputPer1M: j.data.outputPer1M } });
}
