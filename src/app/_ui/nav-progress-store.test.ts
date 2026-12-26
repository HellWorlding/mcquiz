import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NAV_PROGRESS_GIVE_UP_MS } from "./nav-timing";

// 상태가 모듈에 하나뿐이라 테스트마다 새로 읽는다
async function freshStore() {
  vi.resetModules();
  return (await import("./nav-progress-store")).navProgress;
}
const flush = () => Promise.resolve();

describe("navProgress", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("처음에는 멈춰 있다", async () => {
    const p = await freshStore();
    expect(p.isActive()).toBe(false);
    expect(p.title()).toBeNull();
    expect(p.shellSeen()).toBe(false);
  });

  it("시작 → 주소 바뀜(틀 없음)이면 끝난다. 듣는 쪽에 두 번 알린다", async () => {
    const p = await freshStore();
    const heard = vi.fn();
    p.subscribe(heard);
    p.start("가상 과목");
    expect(p.isActive()).toBe(true);
    expect(p.title()).toBe("가상 과목");
    p.routeChanged();
    expect(p.isActive()).toBe(false);
    expect(p.title()).toBeNull();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("틀이 떠 있으면 주소가 바뀌어도 틀이 내려갈 때까지 간다", async () => {
    const p = await freshStore();
    p.start();
    const release = p.shellMounted();
    p.routeChanged();
    expect(p.isActive()).toBe(true);
    release();
    await flush();
    expect(p.isActive()).toBe(false);
  });

  it("같은 틀의 release 를 두 번 불러도 한 번만 센다", async () => {
    const p = await freshStore();
    const a = p.shellMounted();
    const b = p.shellMounted();
    a();
    a();
    await flush();
    expect(p.isActive()).toBe(true);
    b();
    await flush();
    expect(p.isActive()).toBe(false);
  });

  it("같은 커밋에서 경로 틀이 내려가고 안쪽 틀이 뜨면 끊기지 않고, 보였던 틀이면 안쪽 틀은 바로 이어 보인다", async () => {
    const p = await freshStore();
    p.start();
    p.routeChanged();
    const route = p.shellMounted();
    // 경로 틀이 보이는 상태로 내려간다 (DelayedShell 정리 순서: release → markShellSeen)
    route();
    p.markShellSeen();
    const inner = p.shellMounted();
    expect(p.shellSeen()).toBe(true);
    await flush();
    expect(p.isActive()).toBe(true);
    expect(p.shellSeen()).toBe(true);
    inner();
    await flush();
    expect(p.isActive()).toBe(false);
    expect(p.shellSeen()).toBe(false);
  });

  it("새 이동을 시작하면 지난 이동의 '보였음' 은 지운다", async () => {
    const p = await freshStore();
    const s = p.shellMounted();
    p.markShellSeen();
    p.start();
    expect(p.shellSeen()).toBe(false);
    s();
  });

  it("주소가 끝내 바뀌지 않으면(취소된 이동) 15초 뒤 거둔다", async () => {
    const p = await freshStore();
    p.start();
    vi.advanceTimersByTime(NAV_PROGRESS_GIVE_UP_MS - 1);
    expect(p.isActive()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(p.isActive()).toBe(false);
  });

  it("다시 누르면 포기 시계를 새로 센다", async () => {
    const p = await freshStore();
    p.start();
    vi.advanceTimersByTime(NAV_PROGRESS_GIVE_UP_MS - 10);
    p.start();
    vi.advanceTimersByTime(20);
    expect(p.isActive()).toBe(true);
  });
});
