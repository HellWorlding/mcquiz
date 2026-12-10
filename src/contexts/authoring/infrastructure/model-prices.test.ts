import { describe, expect, it } from "vitest";
import { MODEL_PRICES, priceOf, resolvePrices } from "./model-prices";

const table = { gen: { inputPer1M: 1, outputPer1M: 4, cachedInputPer1M: 0.1 }, judge: { inputPer1M: 0.5, outputPer1M: 2, cachedInputPer1M: 0.05 }, bad: { inputPer1M: 0, outputPer1M: 2, cachedInputPer1M: 0 } };

describe("모델 단가 표", () => {
  it("gpt-6.1-terra 단가가 들어 있고, 다른 모델은 모른다", () => {
    expect(MODEL_PRICES["gpt-6.1-terra"]).toEqual({ inputPer1M: 1, cachedInputPer1M: 0.05, outputPer1M: 5 });
    expect(resolvePrices({ generate: "gpt-6.1-terra", judge: "gpt-6.1-terra" })).toEqual({ ok: true, data: { generate: { inputPer1M: 1, cachedInputPer1M: 0.05, outputPer1M: 5 }, judge: { inputPer1M: 1, cachedInputPer1M: 0.05, outputPer1M: 5 } } });
    expect(resolvePrices({ generate: "a", judge: "b" })).toEqual({ ok: false, error: "price_unknown" });
  });
  it("표에 있으면 단가를 돌려준다", () => {
    expect(resolvePrices({ generate: "gen", judge: "judge" }, table)).toEqual({ ok: true, data: { generate: { inputPer1M: 1, outputPer1M: 4, cachedInputPer1M: 0.1 }, judge: { inputPer1M: 0.5, outputPer1M: 2, cachedInputPer1M: 0.05 } } });
  });
  it("둘 중 하나라도 모르면 price_unknown", () => {
    expect(resolvePrices({ generate: "gen", judge: "nope" }, table)).toEqual({ ok: false, error: "price_unknown" });
    expect(resolvePrices({ generate: "nope", judge: "judge" }, table)).toEqual({ ok: false, error: "price_unknown" });
  });
  it("0 이하·비정상 값, 객체 기본 속성 이름은 모르는 모델이다", () => {
    expect(priceOf("bad", table).ok).toBe(false);
    expect(priceOf("toString", table).ok).toBe(false);
    expect(priceOf("constructor", table).ok).toBe(false);
  });
});
