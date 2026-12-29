import { describe, expect, it } from "vitest";
import { kstLabel, quotaNotice } from "./quota-notice";

const q = { limit: 10, used: 10, remaining: 0, windowHours: 12, resetAt: "2026-12-30T15:05:00.000Z" };

describe("AI 질문 한도 안내", () => {
  it("한국 시각으로 날짜·오전/오후를 적는다 (UTC 15시 = 다음 날 0시)", () => {
    expect(kstLabel("2026-12-30T15:05:00.000Z")).toBe("12월 31일 오전 12:05");
    expect(kstLabel("2026-12-30T04:30:00.000Z")).toBe("12월 30일 오후 1:30");
    expect(kstLabel("nope")).toBeNull();
  });

  it("다 썼으면 언제 다시 되는지까지, 남았으면 안내 없음", () => {
    expect(quotaNotice(q)).toBe("최근 12시간 동안 AI 질문 10회를 다 썼어요. 12월 31일 오전 12:05부터 다시 물어볼 수 있어요.");
    expect(quotaNotice({ ...q, resetAt: null })).toBe("최근 12시간 동안 AI 질문 10회를 다 썼어요.");
    expect(quotaNotice({ ...q, remaining: 1, used: 9 })).toBeNull();
    expect(quotaNotice({ ...q, limit: 0, used: 0 })).toBe("이 계정은 지금 AI 질문을 쓸 수 없어요.");
  });
});
