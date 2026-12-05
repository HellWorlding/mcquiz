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

describe("POST /api/guest-trial — 출처·형식 방어 (검토 반영)", () => {
  it("sec-fetch-site 가 없어도 Origin 이 호스트와 다르면 403, 같으면 통과", async () => {
    expect((await post({ quizKey: "abc" }, { origin: "https://evil.test" })).status).toBe(403);
    expect((await post({ quizKey: "abc" }, { origin: "http://127.0.0.1:3100", host: "127.0.0.1:3100" })).status).toBe(204);
    expect((await post({ quizKey: "abc" }, { origin: "null" })).status).toBe(403);
  });
  it("JSON 이 아닌 본문(text/plain 폼)은 415, 1KB 넘으면 413", async () => {
    const plain = handle(new Request("http://127.0.0.1:3100/api/guest-trial", { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ quizKey: "abc" }) }));
    expect((await plain).status).toBe(415);
    expect((await post({ quizKey: "abc", pad: "x".repeat(2000) })).status).toBe(413);
    // content-length 없이 흘려보내는 큰 본문도 1KB 를 넘는 순간 끊는다 (전체를 메모리에 올리지 않음)
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(512)); } });
    const big = handle(new Request("http://127.0.0.1:3100/api/guest-trial", { method: "POST", headers: { "content-type": "application/json" }, body: stream, duplex: "half" } as RequestInit));
    expect((await big).status).toBe(413);
    expect(pulled).toBeLessThan(8);
  });
  it("쿠키 속성: Max-Age 36시간, SameSite=Lax", async () => {
    const c = (await post({ quizKey: "abc" })).headers.get("set-cookie") ?? "";
    expect(c).toContain("Max-Age=129600");
    expect(c).toContain("SameSite=Lax");
  });
});
