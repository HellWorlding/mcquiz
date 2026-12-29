import { NAV_PROGRESS_GIVE_UP_MS, NAV_STALL_MS } from "./nav-timing";

/**
 * 진행 막대 상태 (브라우저 한 탭에 하나). 막대는 "이동을 시작해 주소가 바뀌기 전" 또는 "틀(DelayedShell)이 떠 있는 동안" 움직인다.
 * 이동 시작: 앱 안 링크 누르기, 뒤로·앞으로 가기, 컨텍스트 화면이 보내는 NAV_START_EVENT(router.push 앞).
 * 이번 이동에서 이미 틀이 보였는지도 여기서 기억한다: 보이던 경로 틀이 내려가고 안쪽 틀이 뜨면 안쪽 틀은 빈칸 없이 바로 보인다.
 * 이동을 시작하고 NAV_STALL_MS 가 지나도 막대가 움직이고 있으면 "멈춤"(504 화면). 막대가 끝나거나 새 이동을 시작하면 풀린다.
 */
type Listener = () => void;

const listeners = new Set<Listener>();
let clickPending = false;
let shells = 0;
/** 이번 이동에서 실제로 보였던 틀이 내려갔는가 */
let seen = false;
/** 이번 이동에서 누른 링크의 data-shell-title (틀 제목에 쓴다). 없으면 null */
let title: string | null = null;
let giveUp: ReturnType<typeof setTimeout> | undefined;
let active = false;
let stall: ReturnType<typeof setTimeout> | undefined;
let stalled = false;
/** 이번 이동의 목적지 (504 화면의 "다시 시도"). 모르면 null */
let target: string | null = null;
/** 이번 이동을 시작한 뒤 새 틀이 떴는가 (앞 화면에 남아 있던 틀과 구별) */
let shellSinceStart = false;

function emit(force = false) {
  const next = clickPending || shells > 0;
  if (next === active && !force) return;
  active = next;
  for (const l of listeners) l();
}

/** 누르기도 틀도 없으면 이번 이동은 끝났다 */
function settle() {
  if (!clickPending && shells === 0) {
    seen = false;
    title = null;
    clearTimeout(stall);
    const was = stalled;
    stalled = false;
    target = null;
    return emit(was);
  }
  emit();
}

export const navProgress = {
  subscribe(l: Listener): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  isActive: (): boolean => active,
  /** 앱 안 이동을 시작했다. shellTitle: 링크가 data-shell-title 로 알려 준 다음 화면 제목, href: 가려는 주소(모르면 null) */
  start(shellTitle: string | null = null, href: string | null = null) {
    clickPending = true;
    shellSinceStart = false;
    seen = false;
    title = shellTitle;
    target = href;
    clearTimeout(giveUp);
    giveUp = setTimeout(() => {
      clickPending = false;
      // 주소가 바뀌지 않고 새 틀도 뜨지 않은 채 포기한 이동은 멈춤(504)으로 세지 않는다 — 앞 화면의 틀이 남아 있어도 (코드래빗 #182)
      if (!shellSinceStart) {
        clearTimeout(stall);
        target = null;
      }
      settle();
    }, NAV_PROGRESS_GIVE_UP_MS);
    clearTimeout(stall);
    stall = setTimeout(() => {
      stalled = true;
      emit(true);
    }, NAV_STALL_MS);
    const was = stalled;
    stalled = false;
    emit(was);
  },
  /** 이동이 NAV_STALL_MS 넘게 끝나지 않았다 (504 화면) */
  isStalled: (): boolean => stalled,
  /** 멈춘 이동의 목적지 (모르면 null) */
  target: (): string | null => target,
  /** 주소(경로·검색어)가 바뀌었다. 틀이 떠 있으면 막대는 그 틀이 내려갈 때까지 간다 */
  routeChanged() {
    clickPending = false;
    clearTimeout(giveUp);
    settle();
  },
  /** 이번 이동에서 누른 링크가 알려 준 다음 화면 제목 (없으면 null) */
  title: (): string | null => title,
  /** 이번 이동에서 보였던 틀이 내려갔는가 (새 틀은 지연 없이 이어서 보인다) */
  shellSeen: (): boolean => seen,
  /** 보였던 틀이 내려간다 (틀의 정리에서 부른다) */
  markShellSeen() {
    seen = true;
  },
  /** 틀이 떴다. 돌려준 함수를 틀이 내려갈 때 부른다 */
  shellMounted(): () => void {
    shells += 1;
    shellSinceStart = true;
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
