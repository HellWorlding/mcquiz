/**
 * 누른 버튼이 늦을 때의 단계 (2026-12-29 시안 "누른 버튼이 늦을 때"). 순수 함수만 둔다 — 화면은 components/PendingFeedback.
 * - idle: 기다리는 중이 아니거나 1초 안쪽(빠른 응답에는 아무것도 바꾸지 않는다)
 * - busy: 1초 넘게 기다림 → 버튼에 "처리 중…" 과 작은 회전 표시
 * - slow: 10초 넘게 기다림 → 아래에 "응답이 늦어요" 알림
 * 컨텍스트 화면이 쓰므로 app/_ui 가 아니라 여기 둔다(경계 규칙). 다른 컨텍스트도 쓰게 되면 shared/ui 로 옮긴다.
 */
export type PendingPhase = "idle" | "busy" | "slow";

export type PendingTiming = {
  /** 이만큼 지나면 버튼에 "처리 중…" */
  busyAfterMs: number;
  /** 이만큼 지나면 "응답이 늦어요" 알림 */
  slowAfterMs: number;
};

/** 두 숫자는 여기 한 곳에만 둔다 */
export const PENDING_TIMING: PendingTiming = { busyAfterMs: 1_000, slowAfterMs: 10_000 };

/** 기다리기 시작하고 elapsedMs 가 지났을 때의 단계 (음수·NaN 은 idle) */
export function pendingPhaseAt(elapsedMs: number, t: PendingTiming = PENDING_TIMING): PendingPhase {
  if (!(elapsedMs >= t.busyAfterMs)) return "idle";
  return elapsedMs >= t.slowAfterMs ? "slow" : "busy";
}

/** 기다리기 시작한 순간 부른다. 단계가 바뀔 때마다 onPhase(busy → slow). 돌려준 함수로 멈춘다(기다림이 끝나면 꼭 부른다) */
export function watchPending(onPhase: (p: PendingPhase) => void, t: PendingTiming = PENDING_TIMING): () => void {
  const busy = setTimeout(() => onPhase("busy"), t.busyAfterMs);
  const slow = setTimeout(() => onPhase("slow"), t.slowAfterMs);
  return () => {
    clearTimeout(busy);
    clearTimeout(slow);
  };
}
