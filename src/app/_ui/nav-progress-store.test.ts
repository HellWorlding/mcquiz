import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NAV_PROGRESS_GIVE_UP_MS, NAV_STALL_MS } from "./nav-timing";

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

  it("504: 틀만 떠 있고 30초가 지나면 멈춤으로 알리고, 내용이 오면 저절로 풀린다", async () => {
    const p = await freshStore();
    const heard = vi.fn();
    p.subscribe(heard);
    p.start(null, "https://example.test/learn/practice");
    // 틀은 레이아웃 효과로 뜨므로 주소 바뀜(useEffect)보다 먼저 센다
    const shell = p.shellMounted();
    p.routeChanged();
    vi.advanceTimersByTime(NAV_STALL_MS - 1);
    expect(p.isStalled()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(p.isStalled()).toBe(true);
    expect(p.target()).toBe("https://example.test/learn/practice");
    const calls = heard.mock.calls.length;
    shell();
    await flush();
    expect(p.isStalled()).toBe(false);
    expect(p.target()).toBeNull();
    expect(heard.mock.calls.length).toBeGreaterThan(calls);
  });

  it("504: 주소가 끝내 안 바뀐 이동(취소일 수 있다)은 15초에 거두고 멈춤으로 보지 않는다", async () => {
    const p = await freshStore();
    p.start();
    vi.advanceTimersByTime(NAV_STALL_MS + 1);
    expect(p.isActive()).toBe(false);
    expect(p.isStalled()).toBe(false);
  });

  it("504: 30초 안에 끝난 이동, 이동 없이 뜬 틀(첫 화면 자리표시)은 멈춤이 아니다", async () => {
    const p = await freshStore();
    p.start();
    p.routeChanged();
    vi.advanceTimersByTime(NAV_STALL_MS * 2);
    expect(p.isStalled()).toBe(false);
    const s = p.shellMounted();
    vi.advanceTimersByTime(NAV_STALL_MS * 2);
    expect(p.isStalled()).toBe(false);
    s();
  });

  it("504: 멈춘 뒤 새 이동을 시작하면 풀리고 시계를 새로 센다", async () => {
    const p = await freshStore();
    p.start();
    const s = p.shellMounted();
    vi.advanceTimersByTime(NAV_STALL_MS);
    expect(p.isStalled()).toBe(true);
    p.start();
    expect(p.isStalled()).toBe(false);
    vi.advanceTimersByTime(NAV_STALL_MS - 1);
    expect(p.isStalled()).toBe(false);
    s();
  });

  it("504: 앞 화면의 틀이 남아 있어도 주소가 안 바뀐 채 포기한 이동은 멈춤이 아니다", async () => {
    const p = await freshStore();
    const before = p.shellMounted();
    p.start();
    vi.advanceTimersByTime(NAV_STALL_MS * 2);
    expect(p.isStalled()).toBe(false);
    before();
  });
});
