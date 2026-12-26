import { describe, expect, it, vi } from "vitest";
import { NAV_TIMING, holdRemainingMs, isInternalNavigation, orNullAfter, shellDelayMs, type LinkClick } from "./nav-timing";

describe("NAV_TIMING", () => {
  it("2026-12-26 결정 값: 0.3초 뒤 틀, 보이면 0.2초 이상", () => {
    expect(NAV_TIMING).toEqual({ showShellAfterMs: 300, minShellVisibleMs: 200 });
  });
});

describe("shellDelayMs", () => {
  it("이동 시작 시각을 모르면 규칙 그대로 0.3초", () => {
    expect(shellDelayMs(null)).toBe(300);
    expect(shellDelayMs(Number.NaN)).toBe(300);
    expect(shellDelayMs(-5)).toBe(300);
  });
  it("이미 기다린 만큼 뺀다", () => {
    expect(shellDelayMs(0)).toBe(300);
    expect(shellDelayMs(120)).toBe(180);
  });
  it("0.3초가 이미 지났으면 0 이하 = 바로 보인다", () => {
    expect(shellDelayMs(300)).toBe(0);
    expect(shellDelayMs(800)).toBeLessThan(0);
  });
  it("다른 숫자도 받는다", () => {
    expect(shellDelayMs(50, { showShellAfterMs: 100, minShellVisibleMs: 0 })).toBe(50);
  });
});

describe("holdRemainingMs", () => {
  it("틀이 보이기 전에 내용이 오면 붙잡지 않는다 (깜박임 없음)", () => {
    expect(holdRemainingMs(0, 300)).toBe(0);
    expect(holdRemainingMs(299, 300)).toBe(0);
  });
  it("보인 직후 내용이 오면 0.2초를 채운다", () => {
    expect(holdRemainingMs(300, 300)).toBe(200);
    expect(holdRemainingMs(350, 300)).toBe(150);
  });
  it("0.2초 이상 보였으면 바로 바꾼다", () => {
    expect(holdRemainingMs(500, 300)).toBe(0);
    expect(holdRemainingMs(2000, 300)).toBe(0);
  });
  it("바로 보인 틀(지연 0 이하)은 마운트부터 센다", () => {
    expect(holdRemainingMs(50, -400)).toBe(150);
    expect(holdRemainingMs(250, 0)).toBe(0);
  });
  it("NaN 은 붙잡지 않는다", () => {
    expect(holdRemainingMs(Number.NaN, 300)).toBe(0);
  });
});

describe("isInternalNavigation", () => {
  const base: LinkClick = {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target: null,
    download: false,
    href: "https://example.test/learn/practice",
    current: "https://example.test/",
  };
  it("앱 안 다른 주소로 가는 왼쪽 누르기", () => {
    expect(isInternalNavigation(base)).toBe(true);
    expect(isInternalNavigation({ ...base, target: "_self" })).toBe(true);
  });
  it("검색어만 달라도 이동이다", () => {
    expect(isInternalNavigation({ ...base, href: "https://example.test/learn/practice?cat=none", current: "https://example.test/learn/practice" })).toBe(true);
  });
  it("새 탭·수정키·가운데 버튼·내려받기는 아니다", () => {
    expect(isInternalNavigation({ ...base, metaKey: true })).toBe(false);
    expect(isInternalNavigation({ ...base, ctrlKey: true })).toBe(false);
    expect(isInternalNavigation({ ...base, shiftKey: true })).toBe(false);
    expect(isInternalNavigation({ ...base, altKey: true })).toBe(false);
    expect(isInternalNavigation({ ...base, button: 1 })).toBe(false);
    expect(isInternalNavigation({ ...base, target: "_blank" })).toBe(false);
    expect(isInternalNavigation({ ...base, download: true })).toBe(false);
  });
  it("외부 주소·mailto·잘못된 주소는 아니다", () => {
    expect(isInternalNavigation({ ...base, href: "https://other.test/x" })).toBe(false);
    expect(isInternalNavigation({ ...base, href: "mailto:a@example.test" })).toBe(false);
    expect(isInternalNavigation({ ...base, href: "::" })).toBe(false);
  });
  it("같은 화면(#만 다르거나 같은 주소)은 아니다", () => {
    expect(isInternalNavigation({ ...base, href: "https://example.test/#top" })).toBe(false);
    expect(isInternalNavigation({ ...base, href: "https://example.test/" })).toBe(false);
  });
});

describe("orNullAfter", () => {
  it("제때 끝나면 값", async () => {
    await expect(orNullAfter(Promise.resolve(7), 50)).resolves.toBe(7);
  });
  it("실패는 null", async () => {
    await expect(orNullAfter(Promise.reject(new Error("x")), 50)).resolves.toBeNull();
  });
  it("늦으면 null", async () => {
    vi.useFakeTimers();
    try {
      const slow = new Promise<number>((r) => setTimeout(() => r(1), 1000));
      const p = orNullAfter(slow, 100);
      await vi.advanceTimersByTimeAsync(100);
      await expect(p).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
