import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, decideAdmission, type AdmissionInput } from "./limits";

const base: AdmissionInput = {
  monthSpentUsd: 1, monthReservedUsd: 0.5, requestMaxUsd: 0.1, userMonthCapUsd: 3,
  globalMonthSpentUsd: 5, globalMonthReservedUsd: 0, globalMonthCapUsd: 15, dailyCount: 0, dailyCap: 20, breakerOn: false, runningJobs: 0,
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
  it("전체 예약분도 전체 상한에 포함", () => {
    expect(code({ globalMonthSpentUsd: 10, globalMonthReservedUsd: 4.9 })).toBe("ok");
    expect(code({ globalMonthSpentUsd: 10, globalMonthReservedUsd: 4.900001 })).toBe("global_cap");
  });
  it("NaN·음수·Infinity 는 invalid_input (fail-closed)", () => {
    expect(code({ monthSpentUsd: NaN })).toBe("invalid_input");
    expect(code({ requestMaxUsd: -0.1 })).toBe("invalid_input");
    expect(code({ globalMonthCapUsd: Infinity })).toBe("invalid_input");
  });
  it("실패는 error 문장을 가진다", () => {
    const r = decideAdmission({ ...base, breakerOn: true });
    expect(!r.ok && r.error.length > 0).toBe(true);
  });
  it("입력을 바꾸지 않는다", () => {
    const copy = { ...base };
    decideAdmission(base);
    expect(base).toEqual(copy);
  });
  it("합이 정확히 cap 이면 항별 반올림 오차로 거부하지 않는다", () => {
    expect(code({ monthSpentUsd: 1.0000005, monthReservedUsd: 1.0000005, requestMaxUsd: 0.999999, userMonthCapUsd: 3 })).toBe("ok");
    expect(code({ globalMonthSpentUsd: 7.0000005, globalMonthReservedUsd: 7.0000005, requestMaxUsd: 0.999999, globalMonthCapUsd: 15, monthSpentUsd: 0, monthReservedUsd: 0 })).toBe("ok");
  });
  it("순서: breaker > concurrent > daily > user > global", () => {
    const all = { breakerOn: true, runningJobs: 1, dailyCount: 20, monthSpentUsd: 3, globalMonthSpentUsd: 15 };
    expect(code(all)).toBe("breaker");
    expect(code({ ...all, breakerOn: false })).toBe("concurrent");
    expect(code({ ...all, breakerOn: false, runningJobs: 0 })).toBe("daily_cap");
    expect(code({ ...all, breakerOn: false, runningJobs: 0, dailyCount: 0 })).toBe("user_cap");
  });
  it("기본값 상수", () => expect(DEFAULT_LIMITS).toEqual({ userMonthCapUsd: 3, adminMonthCapUsd: 30, globalMonthCapUsd: 15, dailyVariantCap: 20, dailyUploadCap: 3 }));
});
