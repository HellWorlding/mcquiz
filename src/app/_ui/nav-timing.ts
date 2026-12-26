/**
 * 화면 전환 체감 규칙 (2026-12-26 결정). 순수 함수만 둔다 — 시계·DOM 은 부르는 쪽이 넘긴다.
 * - 누르면 바로 위쪽 진행 막대가 움직인다.
 * - 내용이 showShellAfterMs 안에 오면 틀(자리표시)을 보이지 않고 바로 내용을 보인다.
 * - 더 걸리면 틀을 보이고, 한 번 보인 틀은 적어도 minShellVisibleMs 동안 둔 뒤 내용으로 바꾼다(깜박임 방지).
 */
export type NavTiming = {
  /** 이만큼 지나도 내용이 없으면 틀을 보인다 */
  showShellAfterMs: number;
  /** 한 번 보인 틀을 적어도 이만큼은 둔다 */
  minShellVisibleMs: number;
};

/** 두 숫자는 여기 한 곳에만 둔다 */
export const NAV_TIMING: NavTiming = { showShellAfterMs: 300, minShellVisibleMs: 200 };

/** 틀이 공개 목록(요청 간 캐시)을 기다리는 최대 시간. 캐시가 비어 늦으면 회색 틀로 간다 — 틀 자체가 늦어지지 않게 */
export const SHELL_DATA_WAIT_MS = 150;

/** 누른 뒤 이만큼 지나도 주소가 바뀌지 않으면(취소된 이동 등) 진행 막대를 거둔다 */
export const NAV_PROGRESS_GIVE_UP_MS = 15_000;

/**
 * 틀이 지금 마운트될 때 보이기까지 기다릴 시간.
 * sinceNavStartMs: 이번 이동이 시작된 뒤 지난 시간(누른 순간 또는 첫 틀이 뜬 순간부터). 모르면 null → 규칙 그대로.
 * 이미 기다린 만큼 뺀다: 경로 틀 뒤에 이어 뜨는 안쪽 틀이 다시 0.3초 비었다가 나타나지 않게. 음수면 바로 보인다.
 */
export function shellDelayMs(sinceNavStartMs: number | null, t: NavTiming = NAV_TIMING): number {
  if (sinceNavStartMs === null || !Number.isFinite(sinceNavStartMs) || sinceNavStartMs < 0) return t.showShellAfterMs;
  return t.showShellAfterMs - sinceNavStartMs;
}

/**
 * 내용이 도착해 틀이 사라지려는 순간, 틀을 더 붙잡아 둘 시간.
 * mountedForMs: 틀이 마운트된 뒤 지난 시간, delayMs: 그 틀이 보이기까지 기다린 시간(shellDelayMs).
 * 아직 보이지 않았으면 0(바로 내용), 보였으면 최소 노출 시간까지 남은 만큼.
 */
export function holdRemainingMs(mountedForMs: number, delayMs: number, t: NavTiming = NAV_TIMING): number {
  const visibleFor = mountedForMs - Math.max(0, delayMs);
  if (!(visibleFor >= 0)) return 0;
  return Math.max(0, t.minShellVisibleMs - visibleFor);
}

/** 링크 누르기 한 번의 정보 (DOM 이벤트에서 뽑은 값) */
export type LinkClick = {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** a 요소의 target 속성 (없으면 null) */
  target: string | null;
  /** download 속성이 있는가 */
  download: boolean;
  /** a.href (절대 주소) */
  href: string;
  /** 지금 주소 (절대 주소) */
  current: string;
};

/** 이 누르기가 앱 안의 다른 화면으로 가는 이동인가 (진행 막대를 켤지). 새 탭·외부·같은 화면의 #이동·내려받기는 아니다 */
export function isInternalNavigation(c: LinkClick): boolean {
  if (c.button !== 0 || c.metaKey || c.ctrlKey || c.shiftKey || c.altKey) return false;
  if (c.download) return false;
  if (c.target && c.target !== "_self") return false;
  let to: URL;
  let from: URL;
  try {
    to = new URL(c.href);
    from = new URL(c.current);
  } catch {
    return false;
  }
  if (to.protocol !== "http:" && to.protocol !== "https:") return false;
  if (to.origin !== from.origin) return false;
  return to.pathname !== from.pathname || to.search !== from.search;
}

/** 약속이 ms 안에 끝나면 그 값, 아니면 null (늦은 결과는 버린다. 실패도 null). 틀이 느린 조회를 기다리지 않게 */
export function orNullAfter<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}
