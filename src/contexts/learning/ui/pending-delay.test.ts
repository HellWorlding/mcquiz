import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PENDING_TIMING, isSlowAt, msUntilSlow, pendingPhaseAt, watchPending, type PendingPhase } from "./pending-delay";

describe("PENDING_TIMING", () => {
  it("시안 값: 1초 뒤 처리 중, 10초 뒤 응답 늦음", () => {
    expect(PENDING_TIMING).toEqual({ busyAfterMs: 1_000, slowAfterMs: 10_000 });
  });
});

describe("pendingPhaseAt", () => {
  it("1초 안쪽은 아무것도 바꾸지 않는다", () => {
    expect(pendingPhaseAt(0)).toBe("idle");
    expect(pendingPhaseAt(999)).toBe("idle");
  });
  it("1초부터 처리 중, 10초부터 늦음", () => {
    expect(pendingPhaseAt(1_000)).toBe("busy");
    expect(pendingPhaseAt(9_999)).toBe("busy");
    expect(pendingPhaseAt(10_000)).toBe("slow");
    expect(pendingPhaseAt(60_000)).toBe("slow");
  });
  it("음수·NaN 은 idle (느리게 보이지 않는 쪽)", () => {
    expect(pendingPhaseAt(-5)).toBe("idle");
    expect(pendingPhaseAt(Number.NaN)).toBe("idle");
  });
});

describe("watchPending", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("1초에 busy, 10초에 slow 를 한 번씩 알린다", () => {
    const seen: PendingPhase[] = [];
    const stop = watchPending((p) => seen.push(p));
    vi.advanceTimersByTime(999);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["busy"]);
    vi.advanceTimersByTime(8_999);
    expect(seen).toEqual(["busy"]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["busy", "slow"]);
    vi.advanceTimersByTime(60_000);
    expect(seen).toEqual(["busy", "slow"]);
    stop();
  });
  it("1초 안에 끝나면(멈추면) 아무것도 알리지 않는다", () => {
    const onPhase = vi.fn();
    const stop = watchPending(onPhase);
    vi.advanceTimersByTime(500);
    stop();
    vi.advanceTimersByTime(20_000);
    expect(onPhase).not.toHaveBeenCalled();
  });
  it("처리 중에 끝나면 늦음 알림은 오지 않는다", () => {
    const seen: PendingPhase[] = [];
    const stop = watchPending((p) => seen.push(p));
    vi.advanceTimersByTime(3_000);
    stop();
    vi.advanceTimersByTime(20_000);
    expect(seen).toEqual(["busy"]);
  });
  it("시간 값을 바꿔 넣을 수 있다", () => {
    const seen: PendingPhase[] = [];
    const stop = watchPending((p) => seen.push(p), { busyAfterMs: 10, slowAfterMs: 20 });
    vi.advanceTimersByTime(20);
    expect(seen).toEqual(["busy", "slow"]);
    stop();
  });
});

describe("요청별 늦음 (isSlowAt · msUntilSlow)", () => {
  /** 요청 [시작, 끝) 목록에서 at 시각에 진행 중인 요청들의 시작 시각 */
  const inFlight = (reqs: [number, number][], at: number) => reqs.filter(([s, e]) => s <= at && at < e).map(([s]) => s);

  it("A(0~6초)·B(5~11초) 가 이어져 11초 동안 늘 기다려도 한 요청이 10초를 넘지 않으면 늦음이 아니다", () => {
    const reqs: [number, number][] = [
      [0, 6_000],
      [5_000, 11_000],
    ];
    for (let at = 0; at <= 12_000; at += 250) expect(isSlowAt(inFlight(reqs, at), at)).toBe(false);
  });
  it("A 가 끝나면 다음 점검은 B 기준 (B 시작 + 10초)", () => {
    expect(msUntilSlow([0, 5_000], 3_000)).toBe(7_000);
    expect(msUntilSlow([5_000], 6_000)).toBe(9_000);
  });
  it("멈춘 요청: 시작 10초부터 늦음, 그 전에는 아니다", () => {
    expect(isSlowAt([0], 9_999)).toBe(false);
    expect(isSlowAt([0], 10_000)).toBe(true);
    expect(isSlowAt([0, 9_000], 30_000)).toBe(true);
    expect(msUntilSlow([0], 12_000)).toBe(0);
  });
  it("진행 중인 요청이 없으면 늦음 아님·점검 없음", () => {
    expect(isSlowAt([], 99_000)).toBe(false);
    expect(msUntilSlow([], 0)).toBeNull();
  });
});
