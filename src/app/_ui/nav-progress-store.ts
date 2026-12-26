import { NAV_PROGRESS_GIVE_UP_MS } from "./nav-timing";

/**
 * 진행 막대 상태 (브라우저 한 탭에 하나). 막대는 "링크를 눌러 주소가 바뀌기 전" 또는 "틀(DelayedShell)이 떠 있는 동안" 움직인다.
 * 이번 이동이 언제 시작됐는지도 여기서 센다: 안쪽 틀이 이미 지난 시간을 빼고 나타나게(nav-timing.shellDelayMs).
 * 시각은 performance.now() (문서 로드 시작이 0) — 처음 열 때(서버가 그린 틀)는 0 부터 센다.
 */
type Listener = () => void;

const listeners = new Set<Listener>();
let clickPending = false;
let shells = 0;
/** 이번 이동이 시작된 시각. null = 진행 중인 이동 없음. 처음 열 때는 문서 로드 시작(0) */
let startedAt: number | null = 0;
/** 이번 이동에서 누른 링크의 data-shell-title (틀 제목에 쓴다). 없으면 null */
let title: string | null = null;
let giveUp: ReturnType<typeof setTimeout> | undefined;
let active = false;

const now = () => (typeof performance !== "undefined" ? performance.now() : 0);

function emit() {
  const next = clickPending || shells > 0;
  if (next === active) return;
  active = next;
  for (const l of listeners) l();
}

/** 누르기도 틀도 없으면 이번 이동은 끝났다 */
function settle() {
  if (!clickPending && shells === 0) {
    startedAt = null;
    title = null;
  }
  emit();
}

export const navProgress = {
  subscribe(l: Listener): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  isActive: (): boolean => active,
  /** 앱 안 링크를 눌렀다. shellTitle: 링크가 data-shell-title 로 알려 준 다음 화면 제목 */
  start(shellTitle: string | null = null) {
    clickPending = true;
    startedAt = now();
    title = shellTitle;
    clearTimeout(giveUp);
    giveUp = setTimeout(() => {
      clickPending = false;
      settle();
    }, NAV_PROGRESS_GIVE_UP_MS);
    emit();
  },
  /** 주소(경로·검색어)가 바뀌었다. 틀이 떠 있으면 막대는 그 틀이 내려갈 때까지 간다 */
  routeChanged() {
    clickPending = false;
    clearTimeout(giveUp);
    settle();
  },
  /** 이번 이동에서 누른 링크가 알려 준 다음 화면 제목 (없으면 null) */
  title: (): string | null => title,
  /** 이번 이동이 시작된 뒤 지난 시간. 진행 중인 이동이 없으면 null */
  sinceStart(): number | null {
    return startedAt === null ? null : now() - startedAt;
  },
  /** 틀이 떴다. 돌려준 함수를 틀이 내려갈 때 부른다 */
  shellMounted(): () => void {
    // 누르지 않고 시작된 이동(router.push·뒤로 가기)은 첫 틀이 뜬 순간을 시작으로 본다
    if (startedAt === null) startedAt = now();
    shells += 1;
    emit();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      shells -= 1;
      // 같은 커밋에서 경로 틀이 내려가고 안쪽 틀이 뜨므로, 끝났는지는 커밋이 끝난 뒤에 본다
      queueMicrotask(settle);
    };
  },
};
