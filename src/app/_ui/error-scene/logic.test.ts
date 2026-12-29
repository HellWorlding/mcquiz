import { describe, expect, it } from "vitest";
import { EMPTY_RETRY_LOG, RETRY_EVERY_MS, RETRY_MAX, RETRY_PENDING_MAX_MS, isUnavailable, maskEmail, onRetryStart, onSceneShown, secondsLeft } from "./logic";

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
  it("시도가 실패해 다시 뜬 화면은 횟수를 잇고, 실패한 시각을 적는다", () => {
    const started = onRetryStart(onSceneShown(EMPTY_RETRY_LOG, 0), 12_000);
    expect(started).toEqual({ tries: 1, pendingSince: 12_000, failedAt: null });
    expect(onSceneShown(started, 13_000)).toEqual({ tries: 1, pendingSince: null, failedAt: 13_000 });
  });
  it("느리게 실패해도(간격의 몇 배가 지나도) 세 번에서 멈춘다", () => {
    let log = onSceneShown(EMPTY_RETRY_LOG, 0);
    let t = 0;
    for (let i = 0; i < 3; i++) {
      t += RETRY_EVERY_MS;
      log = onRetryStart(log, t);
      t += 90_000; // 시도 하나가 90초 뒤에야 실패로 돌아온다
      log = onSceneShown(log, t);
    }
    expect(log.tries).toBe(RETRY_MAX);
  });
  it("실패한 화면이 곧바로 다시 그려진 것(기다리던 시도 없음)도 잇는다", () => {
    const failed = { tries: 2, pendingSince: null, failedAt: 1_000 };
    expect(onSceneShown(failed, 1_000 + RETRY_EVERY_MS)).toEqual(failed);
  });
  it("처음이거나, 실패 뒤 오래 지났거나, 기다리던 시도가 너무 오래됐으면 새 장애로 0 부터", () => {
    expect(onSceneShown(EMPTY_RETRY_LOG, 5)).toEqual(EMPTY_RETRY_LOG);
    expect(onSceneShown({ tries: 3, pendingSince: null, failedAt: 0 }, RETRY_EVERY_MS * 2 + 1).tries).toBe(0);
    expect(onSceneShown({ tries: 3, pendingSince: 0, failedAt: null }, RETRY_PENDING_MAX_MS + 1).tries).toBe(0);
  });
  it("손으로 누른 시도는 새로 센다", () => {
    expect(onRetryStart({ tries: 3, pendingSince: null, failedAt: 5 }, 10, true)).toEqual({ tries: 1, pendingSince: 10, failedAt: null });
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
