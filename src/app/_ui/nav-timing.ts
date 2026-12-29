/**
 * 화면 전환 체감 규칙 (2026-12-26 결정). 순수 함수만 둔다 — 시계·DOM 은 부르는 쪽이 넘긴다.
 * - 누르면 바로 위쪽 진행 막대가 움직인다.
 * - 내용이 showShellAfterMs 안에 오면 틀(자리표시)을 보이지 않고 바로 내용을 보인다.
 *   (실제 틀 지연은 SHELL_DELAY_MS: React 의 공개 지연과 겹치지 않게 여유를 더하고, 틀이 놓인 순간부터 센다)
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

/**
 * 링크가 아닌 이동(router.push)을 시작한다고 알리는 window 이벤트 이름. 컨텍스트 화면은 app/_ui 를 import 할 수 없어(경계 규칙)
 * 이 글자로만 약속한다: `window.dispatchEvent(new CustomEvent("mcquiz:nav-start", { detail: { title } }))` 를 router.push 직전에.
 */
export const NAV_START_EVENT = "mcquiz:nav-start";

/** 누른 뒤 이만큼 지나도 주소가 바뀌지 않으면(취소된 이동 등) 진행 막대를 거둔다 */
export const NAV_PROGRESS_GIVE_UP_MS = 15_000;

/**
 * 이동을 시작하고 이만큼 지나도 막대가 끝나지 않으면(틀만 떠 있고 내용이 안 옴) 504 화면을 덮는다 (2026-12-29 시안).
 * 주소가 안 바뀐 채 15초가 지나면 막대를 먼저 거두므로(취소된 이동일 수 있다) 그 경우는 504 를 띄우지 않는다.
 */
export const NAV_STALL_MS = 30_000;

/**
 * React 가 Suspense 내용 공개를 미루는 시간 (react-dom 19 의 FALLBACK_THROTTLE_MS). 결정 숫자가 아니라 React 의 동작이다.
 * React 는 자리표시(fallback)가 그려진 뒤 이 시간이 지나기 전에는 그 안의 내용을 공개하지 않는다 — 서버가 50ms 에 보내도
 * 실제 교체는 틀이 놓인 뒤 약 300ms 에 일어난다. 그래서 틀의 지연은 "누른 순간" 이 아니라 "틀이 놓인 순간" 부터 센다.
 */
export const REACT_REVEAL_THROTTLE_MS = 300;

/**
 * 틀 지연에 더하는 여유. React 공개 지연(300ms)과 틀 보이기(300ms)가 같은 순간에 겹치면, 내용이 바로 왔는데도
 * 틀이 막 나타나기 시작한 순간에 교체가 일어나 틀이 번쩍인다. 한 프레임 이상(약 3프레임) 늦게 나타나게 해 그 경쟁을 없앤다.
 */
export const REACT_REVEAL_SLACK_MS = 50;

/** 틀이 놓인 뒤 보이기 시작할 때까지 기다리는 시간 (CSS --shell-delay). 서버·클라이언트 모두 이 값을 그린다 */
export const SHELL_DELAY_MS = Math.max(NAV_TIMING.showShellAfterMs, REACT_REVEAL_THROTTLE_MS) + REACT_REVEAL_SLACK_MS;

/** 내려가는 틀의 실제 불투명도가 이 값보다 낮으면 "보이지 않았다" 로 본다 (나타나기 시작한 직후의 옅은 틀은 붙잡지 않는다) */
export const SHELL_SEEN_OPACITY = 0.5;

/**
 * 내용이 도착해 틀이 사라지려는 순간, 틀을 더 붙잡아 둘 시간. 시각 계산이 아니라 틀의 실제 상태로 판단한다.
 * opacity: 그 순간 틀의 실제(계산된) 불투명도 0~1. visibleForMs: 틀이 나타나기 시작한 뒤 지난 시간(아직 시작 전이면 null).
 * 거의 투명했으면 0(바로 내용, 깜박임 없음). 보였으면 최소 노출 시간까지 남은 만큼.
 */
export function holdRemainingMs(opacity: number, visibleForMs: number | null, t: NavTiming = NAV_TIMING): number {
  if (!(opacity >= SHELL_SEEN_OPACITY)) return 0;
  if (visibleForMs === null || !(visibleForMs >= 0)) return 0;
  return Math.max(0, t.minShellVisibleMs - visibleForMs);
}

/** 계산된 색(getComputedStyle)이 투명한가: 빈 값·transparent·알파 0(rgba(…, 0) 또는 색공간 표기의 "/ 0") */
export function isTransparentColor(c: string): boolean {
  const v = c.trim();
  return !v || v === "transparent" || /^rgba\([^)]*,\s*0\s*\)$/.test(v) || /\/\s*0\s*\)$/.test(v);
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
