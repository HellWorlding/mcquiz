import { describe, expect, it } from "vitest";
import { AI_LIMIT_ADMIN, AI_LIMIT_USER, computeQuota, isQuotaExceededMessage, kstLabel, quotaAfterCharge, quotaExceededMessage, quotaLimit } from "./quota";

const now = new Date("2026-11-28T12:00:00Z");
const h = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3600 * 1000).toISOString();

describe("K5 AI 한도", () => {
  it("한도는 개인 ai_limit > 관리자 100 > 일반 10", () => {
    expect(quotaLimit({ isAdmin: false, aiLimit: null })).toBe(AI_LIMIT_USER);
    expect(quotaLimit({ isAdmin: true, aiLimit: null })).toBe(AI_LIMIT_ADMIN);
    expect(quotaLimit({ isAdmin: true, aiLimit: 3 })).toBe(3);
    expect(quotaLimit({ isAdmin: false, aiLimit: 50 })).toBe(50);
  });
  it("12시간 창 안의 기록만 세고 resetAt 은 가장 오래된 기록 + 12시간", () => {
    const q = computeQuota(now, [h(13), h(11), h(1)], 10);
    expect(q.used).toBe(2);
    expect(q.remaining).toBe(8);
    expect(q.windowHours).toBe(12);
    expect(q.resetAt).toBe(new Date(now.getTime() + 1 * 3600 * 1000).toISOString());
  });
  it("기록이 없으면 resetAt null, 남은 횟수는 한도 그대로", () => {
    expect(computeQuota(now, [], 10)).toEqual({ limit: 10, used: 0, remaining: 10, windowHours: 12, resetAt: null });
  });
  it("한도를 넘어도 remaining 은 0 아래로 가지 않는다", () => {
    const q = computeQuota(now, [h(1), h(2), h(3)], 2);
    expect(q.remaining).toBe(0);
    expect(quotaAfterCharge(q, { at: now.toISOString(), used: 4 }).remaining).toBe(0);
    expect(quotaExceededMessage(q)).toContain("12시간에 2회");
  });
  it("quotaAfterCharge 는 준비 시점 값이 아니라 원장의 used 로 남은 횟수를 만든다 (동시 요청)", () => {
    const prep = { limit: 2, used: 0, remaining: 2, windowHours: 12, resetAt: null };
    expect(quotaAfterCharge(prep, { at: "2026-12-05T00:00:00.000Z", used: 2 })).toEqual({ limit: 2, used: 2, remaining: 0, windowHours: 12, resetAt: "2026-12-05T12:00:00.000Z" });
  });
  it("quotaAfterCharge 는 준비 때 resetAt 이 있으면 그대로 둔다", () => {
    const prep = { limit: 10, used: 3, remaining: 7, windowHours: 12, resetAt: "2026-12-05T09:00:00.000Z" };
    expect(quotaAfterCharge(prep, { at: "2026-12-05T01:00:00.000Z", used: 4 })).toMatchObject({ used: 4, remaining: 6, resetAt: "2026-12-05T09:00:00.000Z" });
  });

  it("한도 초과 문장의 다시 되는 시각은 서버 시간대와 상관없이 한국 시각", () => {
    const q = { limit: 10, used: 10, remaining: 0, windowHours: 12, resetAt: "2026-12-30T06:05:00.000Z" };
    expect(quotaExceededMessage(q)).toBe("AI 질문 한도(12시간에 10회)를 다 썼습니다. 12월 30일 오후 3:05 이후에 다시 할 수 있습니다.");
    expect(quotaExceededMessage({ ...q, resetAt: null })).toBe("AI 질문 한도(12시간에 10회)를 다 썼습니다.");
    expect(isQuotaExceededMessage(quotaExceededMessage(q))).toBe(true);
    expect(isQuotaExceededMessage("답을 받지 못했습니다")).toBe(false);
  });
  it("kstLabel: 자정·해 넘김·잘못된 값", () => {
    expect(kstLabel("2026-12-30T15:05:00.000Z")).toBe("12월 31일 오전 12:05");
    expect(kstLabel("2026-12-31T15:00:00.000Z")).toBe("1월 1일 오전 12:00");
    expect(kstLabel("nope")).toBeNull();
  });
});
