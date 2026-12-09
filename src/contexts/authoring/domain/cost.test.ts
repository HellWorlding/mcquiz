import { describe, expect, it } from "vitest";
import { estimateCost } from "./cost";

const mini = { inputPer1M: 0.4, outputPer1M: 1.6 };

describe("estimateCost", () => {
  it("1문항 손계산: 생성 0.002756, 검증 0.001196, 합 0.003952", () => {
    // n=1.3 → 생성 입력 3250×0.4=1300 + 출력 910×1.6=1456 ; 검증 입력 1950×0.4=780 + 출력 260×1.6=416 (µUSD)
    const c = estimateCost(mini, mini, 1);
    expect(c.generateUsd).toBe(0.002756);
    expect(c.judgeUsd).toBe(0.001196);
    expect(c.totalUsd).toBe(0.003952);
  });
  it("maxUsd 는 합의 1.5배", () => expect(estimateCost(mini, mini, 1).maxUsd).toBe(0.005928));
  it("문항 수에 비례 (5문항)", () => expect(estimateCost(mini, mini, 5).totalUsd).toBe(0.01976));
  it("0문항은 0", () => expect(estimateCost(mini, mini, 0).totalUsd).toBe(0));
  it("생성·검증 단가를 따로 쓴다", () => {
    const c = estimateCost({ inputPer1M: 0, outputPer1M: 0 }, mini, 1);
    expect(c.generateUsd).toBe(0);
    expect(c.judgeUsd).toBe(0.001196);
  });
  it("부동소수 흔들림 없음 (6자리 이내)", () => {
    const c = estimateCost({ inputPer1M: 0.15, outputPer1M: 0.6 }, mini, 3);
    expect(Number(c.totalUsd.toFixed(6))).toBe(c.totalUsd);
  });
});
