import { describe, expect, it, vi } from "vitest";
import {
  NAV_TIMING,
  REACT_REVEAL_SLACK_MS,
  REACT_REVEAL_THROTTLE_MS,
  SHELL_DELAY_MS,
  SHELL_SEEN_OPACITY,
  holdRemainingMs,
  isInternalNavigation,
  isTransparentColor,
  orNullAfter,
  type LinkClick,
} from "./nav-timing";

describe("NAV_TIMING", () => {
  it("2026-12-26 결정 값: 0.3초 뒤 틀, 보이면 0.2초 이상", () => {
    expect(NAV_TIMING).toEqual({ showShellAfterMs: 300, minShellVisibleMs: 200 });
  });
});

describe("SHELL_DELAY_MS", () => {
  it("결정 숫자(0.3초)는 그대로 두고, React 공개 지연(300ms)과 겹치지 않게 여유를 더한다", () => {
    expect(REACT_REVEAL_THROTTLE_MS).toBe(300);
    expect(REACT_REVEAL_SLACK_MS).toBeGreaterThanOrEqual(17); // 한 프레임 이상
    expect(SHELL_DELAY_MS).toBe(NAV_TIMING.showShellAfterMs + REACT_REVEAL_SLACK_MS);
    expect(SHELL_DELAY_MS).toBeGreaterThan(REACT_REVEAL_THROTTLE_MS);
  });
});

describe("holdRemainingMs", () => {
  it("틀이 보이기 전에 내용이 오면 붙잡지 않는다 (깜박임 없음)", () => {
    expect(holdRemainingMs(0, null)).toBe(0);
    expect(holdRemainingMs(0, 0)).toBe(0);
  });
  it("300ms 경계에서 막 나타나기 시작한 틀(거의 투명)은 붙잡지 않는다 — React 공개 지연과 겹친 빠른 이동", () => {
    // 예전 계산은 (마운트 300ms, 지연 300ms) 에서 200ms 를 붙잡아 빠른 이동에 틀을 0.2초 보였다
    expect(holdRemainingMs(0.05, 5)).toBe(0);
    expect(holdRemainingMs(0.49, 30)).toBe(0);
  });
  it("실제로 보인 직후 내용이 오면 0.2초를 채운다", () => {
    expect(holdRemainingMs(1, 0)).toBe(200);
    expect(holdRemainingMs(0.8, 50)).toBe(150);
  });
  it("0.2초 이상 보였으면 바로 바꾼다", () => {
    expect(holdRemainingMs(1, 200)).toBe(0);
    expect(holdRemainingMs(1, 1700)).toBe(0);
  });
  it("나타난 시각을 모르거나 NaN 이면 붙잡지 않는다 (느리게 하지 않는 쪽)", () => {
    expect(holdRemainingMs(1, null)).toBe(0);
    expect(holdRemainingMs(Number.NaN, 0)).toBe(0);
    expect(holdRemainingMs(1, Number.NaN)).toBe(0);
  });
  it("문턱 불투명도는 0.5", () => {
    expect(SHELL_SEEN_OPACITY).toBe(0.5);
    expect(holdRemainingMs(0.5, 0)).toBe(200);
  });
});

describe("isTransparentColor", () => {
  it("투명한 계산 색", () => {
    expect(isTransparentColor("")).toBe(true);
    expect(isTransparentColor("transparent")).toBe(true);
    expect(isTransparentColor("rgba(0, 0, 0, 0)")).toBe(true);
    expect(isTransparentColor("oklch(0.5 0.1 200 / 0)")).toBe(true);
  });
  it("보이는 색 (파랑 0 인 rgb·반투명 포함)", () => {
    expect(isTransparentColor("rgb(10, 20, 0)")).toBe(false);
    expect(isTransparentColor("rgba(0, 0, 0, 0.5)")).toBe(false);
    expect(isTransparentColor("oklch(0.98 0 0)")).toBe(false);
    expect(isTransparentColor("oklch(0.5 0.1 200 / 0.6)")).toBe(false);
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
