import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, decideAdmission, type AdmissionInput } from "./limits";

const base: AdmissionInput = {
  monthSpentUsd: 1, monthReservedUsd: 0.5, requestMaxUsd: 0.1, userMonthCapUsd: 3,
  globalMonthSpentUsd: 5, globalMonthCapUsd: 15, dailyCount: 0, dailyCap: 20, breakerOn: false, runningJobs: 0,
};
const code = (o: Partial<AdmissionInput>) => {
  const r = decideAdmission({ ...base, ...o });
  return r.ok ? "ok" : r.code;
};

describe("decideAdmission", () => {
  it("모두 여유면 허용", () => expect(code({})).toBe("ok"));
  it("breaker", () => expect(code({ breakerOn: true })).toBe("breaker"));
  it("concurrent (UG36)", () => expect(code({ runningJobs: 1 })).toBe("concurrent"));
  it("daily_cap 경계: cap-1 허용, cap 거부 (UG21)", () => {
    expect(code({ dailyCount: 19 })).toBe("ok");
    expect(code({ dailyCount: 20 })).toBe("daily_cap");
  });
  it("user_cap 경계: spent+reserved+max = cap 허용, 초과 거부 (UG20)", () => {
    expect(code({ monthSpentUsd: 2, monthReservedUsd: 0.9, requestMaxUsd: 0.1 })).toBe("ok");
    expect(code({ monthSpentUsd: 2, monthReservedUsd: 0.9, requestMaxUsd: 0.100001 })).toBe("user_cap");
  });
  it("global_cap 경계", () => {
    expect(code({ globalMonthSpentUsd: 14.9 })).toBe("ok");
    expect(code({ globalMonthSpentUsd: 14.900001 })).toBe("global_cap");
  });
  it("순서: breaker > concurrent > daily > user > global", () => {
    const all = { breakerOn: true, runningJobs: 1, dailyCount: 20, monthSpentUsd: 3, globalMonthSpentUsd: 15 };
    expect(code(all)).toBe("breaker");
    expect(code({ ...all, breakerOn: false })).toBe("concurrent");
    expect(code({ ...all, breakerOn: false, runningJobs: 0 })).toBe("daily_cap");
    expect(code({ ...all, breakerOn: false, runningJobs: 0, dailyCount: 0 })).toBe("user_cap");
  });
  it("기본값 상수", () => expect(DEFAULT_LIMITS.globalMonthCapUsd).toBe(15));
});
