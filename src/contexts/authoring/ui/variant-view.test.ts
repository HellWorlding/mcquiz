import { describe, expect, it } from "vitest";
import { countOptions, failureKey, reasonKey, summarize } from "./variant-view";

describe("variant-view", () => {
  it("개수 선택지는 문항 수 × 개수 ≤ 5", () => {
    expect(countOptions(1)).toEqual([1, 2, 3, 4, 5]);
    expect(countOptions(2)).toEqual([1, 2]);
    expect(countOptions(5)).toEqual([1]);
    expect(countOptions(6)).toEqual([]);
    expect(countOptions(0)).toEqual([]);
  });
  it("한도·차단기·멈춤 코드는 각자 문구, 모르는 코드는 일반 문구", () => {
    expect(failureKey("daily_cap")).toBe("authoring.variant.err.daily_cap");
    expect(failureKey("user_cap")).toBe("authoring.variant.err.user_cap");
    expect(failureKey("global_cap")).toBe("authoring.variant.err.global_cap");
    expect(failureKey("breaker")).toBe("authoring.variant.err.breaker");
    expect(failureKey("something_new")).toBe("authoring.variant.err.generic");
    expect(failureKey(undefined)).toBe("authoring.variant.err.generic");
  });
  it("못 만든 사유를 묶어 센다", () => {
    expect(reasonKey("answer_mismatch")).toBe("authoring.variant.reason.check");
    expect(reasonKey("zzz")).toBe("authoring.variant.reason.other");
    const s = summarize({ slots: [{ questionId: "a" }, { reasonCode: "same_prompt_as_parent" }, { reasonCode: "same_answer_as_parent" }, { reasonCode: "judge_error" }] });
    expect(s.added).toBe(1);
    expect(s.failed).toBe(3);
    expect(s.questionIds).toEqual(["a"]);
    expect(s.reasons).toEqual([{ key: "authoring.variant.reason.duplicate", n: 2 }, { key: "authoring.variant.reason.other", n: 1 }]);
  });
});
