import { describe, expect, it } from "vitest";
import { estimateCost, ledgerInputPer1M } from "./cost";

const est = (...a: Parameters<typeof estimateCost>) => {
  const r = estimateCost(...a);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const mini = { inputPer1M: 0.4, outputPer1M: 1.6 };

describe("estimateCost", () => {
  it("1문항 손계산: 생성 0.002756, 검증 0.001196, 합 0.003952", () => {
    // n=1.3 → 생성 입력 3250×0.4=1300 + 출력 910×1.6=1456 ; 검증 입력 1950×0.4=780 + 출력 260×1.6=416 (µUSD)
    const c = est(mini, mini, 1);
    expect(c.generateUsd).toBe(0.002756);
    expect(c.judgeUsd).toBe(0.001196);
    expect(c.totalUsd).toBe(0.003952);
  });
  it("maxUsd 는 합의 1.5배", () => expect(est(mini, mini, 1).maxUsd).toBe(0.005928));
  it("문항 수에 비례 (5문항)", () => expect(est(mini, mini, 5).totalUsd).toBe(0.01976));
  it("0·음수·비정수 문항 수는 invalid_count", () => {
    for (const n of [0, -1, 1.5, NaN]) {
      const r = estimateCost(mini, mini, n);
      expect(!r.ok && r.code).toBe("invalid_count");
    }
  });
  it("maxUsd 는 올림 (마이크로달러)", () => {
    const r = est({ inputPer1M: 0.000001, outputPer1M: 0 }, { inputPer1M: 0, outputPer1M: 0 }, 1);
    expect(r.maxUsd).toBeGreaterThanOrEqual(r.totalUsd);
  });
  it("입력 객체를 바꾸지 않는다", () => {
    const p = { inputPer1M: 0.4, outputPer1M: 1.6 };
    est(p, p, 2);
    expect(p).toEqual({ inputPer1M: 0.4, outputPer1M: 1.6 });
  });
  it("생성·검증 단가를 따로 쓴다", () => {
    const c = est({ inputPer1M: 0, outputPer1M: 0 }, mini, 1);
    expect(c.generateUsd).toBe(0);
    expect(c.judgeUsd).toBe(0.001196);
  });
  it("부동소수 흔들림 없음 (6자리 이내)", () => {
    const c = est({ inputPer1M: 0.15, outputPer1M: 0.6 }, mini, 3);
    expect(Number(c.totalUsd.toFixed(6))).toBe(c.totalUsd);
  });
});

describe("ledgerInputPer1M (캐시 가중 입력 단가)", () => {
  const price = { inputPer1M: 1, outputPer1M: 5, cachedInputPer1M: 0.05 };
  it("캐시가 없거나 캐시 단가를 모르면 입력 단가 그대로", () => {
    expect(ledgerInputPer1M({ inputTokens: 1000 }, price)).toBe(1);
    expect(ledgerInputPer1M({ inputTokens: 1000, cachedInputTokens: 500 }, { inputPer1M: 1, outputPer1M: 5 })).toBe(1);
    expect(ledgerInputPer1M({ inputTokens: 0, cachedInputTokens: 0 }, price)).toBe(1);
  });
  it("(입력−캐시)×입력단가 + 캐시×캐시단가 가 되도록 가중한다", () => {
    expect(ledgerInputPer1M({ inputTokens: 1000, cachedInputTokens: 800 }, price)).toBeCloseTo(0.24, 6);
    expect(ledgerInputPer1M({ inputTokens: 1000, cachedInputTokens: 1000 }, price)).toBe(0.05);
  });
  it("캐시가 입력보다 크거나 음수여도 범위 안으로", () => {
    expect(ledgerInputPer1M({ inputTokens: 100, cachedInputTokens: 500 }, price)).toBe(0.05);
    expect(ledgerInputPer1M({ inputTokens: 100, cachedInputTokens: -5 }, price)).toBe(1);
  });
});
