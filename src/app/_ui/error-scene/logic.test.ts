import { describe, expect, it } from "vitest";
import { RETRY_EVERY_MS, RETRY_MAX, isUnavailable, maskEmail, secondsLeft, triesSoFar } from "./logic";

describe("isUnavailable", () => {
  it("오프라인이면 무슨 오류든 503", () => {
    expect(isUnavailable(new Error("x"), false)).toBe(true);
    expect(isUnavailable("문자열", false)).toBe(true);
  });
  it("네트워크 단계 fetch 실패(브라우저별 메시지)는 503", () => {
    for (const m of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "Network request failed"]) {
      expect(isUnavailable(new TypeError(m), true)).toBe(true);
    }
  });
  it("서버가 던진 오류(digest 만)·청크 실패·다른 TypeError 는 500", () => {
    expect(isUnavailable(Object.assign(new Error("An error occurred in the Server Components render."), { digest: "123" }), true)).toBe(false);
    expect(isUnavailable(Object.assign(new Error("Loading chunk 12 failed."), { name: "ChunkLoadError" }), true)).toBe(false);
    expect(isUnavailable(new TypeError("Cannot read properties of undefined"), true)).toBe(false);
    expect(isUnavailable(null, true)).toBe(false);
  });
});

describe("자동 재시도", () => {
  it("시안 값: 12초 간격, 세 번", () => {
    expect(RETRY_EVERY_MS).toBe(12_000);
    expect(RETRY_MAX).toBe(3);
  });
  it("바로 이어서 다시 뜬 화면은 횟수를 이어 센다", () => {
    expect(triesSoFar({ tries: 2, lastAt: 1_000 }, 1_000 + 500)).toBe(2);
  });
  it("처음이거나 오래 지났으면 0 부터", () => {
    expect(triesSoFar({ tries: 0, lastAt: null }, 5)).toBe(0);
    expect(triesSoFar({ tries: 3, lastAt: 0 }, RETRY_EVERY_MS * 2 + 1)).toBe(0);
  });
  it("남은 초는 올림, 다 되면 0", () => {
    expect(secondsLeft(0, 0)).toBe(12);
    expect(secondsLeft(0, 100)).toBe(12);
    expect(secondsLeft(0, 11_001)).toBe(1);
    expect(secondsLeft(0, 12_000)).toBe(0);
    expect(secondsLeft(0, 60_000)).toBe(0);
  });
});

describe("maskEmail", () => {
  it("아이디 앞 세 글자만, 도메인은 숨긴다", () => {
    expect(maskEmail("someone@example.com")).toBe("som…@…");
    expect(maskEmail("ab@example.com")).toBe("ab@…");
  });
  it("이메일이 아니면 보이지 않는다", () => {
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail("")).toBeNull();
    expect(maskEmail("@example.com")).toBeNull();
    expect(maskEmail("no-at-sign")).toBeNull();
  });
});
