import { describe, expect, it } from "vitest";
import { GUEST_TRIAL_COOKIE, isTrialUsed } from "../domain/guest";
import { makeGuestTrialHandler } from "./guest-trial-route";

const NOW = new Date("2026-12-05T03:00:00Z");
const handle = makeGuestTrialHandler(() => NOW);
const post = (body: unknown, headers: Record<string, string> = {}) =>
  handle(new Request("http://127.0.0.1:3100/api/guest-trial", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));

describe("POST /api/guest-trial", () => {
  it("퀴즈키로 체험 쿠키(httpOnly, 오늘 날짜)를 적는다", async () => {
    const res = await post({ quizKey: "abc123" }, { "sec-fetch-site": "same-origin" });
    expect(res.status).toBe(204);
    const c = res.headers.get("set-cookie") ?? "";
    expect(c).toContain("HttpOnly");
    expect(c).toContain("Path=/");
    const value = decodeURIComponent(c.split(";")[0].slice(GUEST_TRIAL_COOKIE.length + 1));
    // 같은 퀴즈는 이어서, 다른 퀴즈는 잠김
    expect(isTrialUsed(value, NOW, "abc123")).toBe(false);
    expect(isTrialUsed(value, NOW, "other")).toBe(true);
  });

  it("다른 사이트에서 온 요청은 거절한다", async () => {
    const res = await post({ quizKey: "abc123" }, { "sec-fetch-site": "cross-site" });
    expect(res.status).toBe(403);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("퀴즈키 모양이 아니면 400 (쿠키 없음)", async () => {
    for (const body of [{}, { quizKey: "" }, { quizKey: "a;b" }, { quizKey: "x".repeat(33) }, { quizKey: 3 }, "not json"]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });
});
