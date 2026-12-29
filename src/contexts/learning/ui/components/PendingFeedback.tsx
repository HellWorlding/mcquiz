"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "@/shared/i18n/client";
import { isSlowAt, msUntilSlow, watchPending, type PendingPhase } from "../pending-delay";

/**
 * 서버 액션을 기다리는 버튼의 피드백 (2026-12-29 시안). 기다림 상태(useTransition 의 isPending, submitting 등)를 그대로 넘긴다.
 * 기다림이 끝나면 바로 idle. 다시 시작하면 1초부터 다시 센다. 버튼 글자(busy)에 쓴다 — 늦음 알림은 useSlowRequests.
 */
export function usePendingDelay(pending: boolean): PendingPhase {
  const [phase, setPhase] = useState<PendingPhase>("idle");
  useEffect(() => {
    if (!pending) return;
    const stop = watchPending(setPhase);
    return () => {
      stop();
      setPhase("idle");
    };
  }, [pending]);
  return pending ? phase : "idle";
}

/**
 * 요청별 늦음. track(약속) 으로 감싼 요청마다 시작 시각을 두고, 끝나면 뺀다. 진행 중인 요청 하나라도 10초를 넘으면 slow.
 * 짧은 요청이 겹쳐 이어지는 것은 늦음이 아니다. 오래된 시각(now)은 거짓 늦음을 만들지 않는다 — 남은 요청이 그만큼 오래된 경우만 참.
 */
export function useSlowRequests(): { slow: boolean; track: <T>(p: Promise<T>) => Promise<T> } {
  const [starts, setStarts] = useState<ReadonlyMap<number, number>>(() => new Map());
  const [now, setNow] = useState(0);
  const seq = useRef(0);
  const track = useCallback(<T,>(p: Promise<T>): Promise<T> => {
    const id = ++seq.current;
    const at = Date.now();
    setStarts((m) => new Map(m).set(id, at));
    const done = () =>
      setStarts((m) => {
        const next = new Map(m);
        next.delete(id);
        return next;
      });
    p.then(done, done);
    return p;
  }, []);
  useEffect(() => {
    const wait = msUntilSlow(starts.values(), Date.now());
    if (wait === null) return;
    const h = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(h);
  }, [starts]);
  return { slow: isSlowAt(starts.values(), now), track };
}

/** 버튼 글자: 평소에는 children, 1초 넘게 기다리면 작은 회전 표시 + "처리 중…" (움직임 줄이기면 돌지 않는다) */
export function PendingLabel({ phase, children }: { phase: PendingPhase; children: ReactNode }) {
  const t = useT();
  if (phase === "idle") return <>{children}</>;
  return (
    <span className="inline-flex items-center justify-center gap-2">
      <svg className="size-4 shrink-0 motion-safe:animate-spin" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity=".35" strokeWidth="2.5" />
        <path d="M9 2 a7 7 0 0 1 7 7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
      {t("auth.processing")}
    </span>
  );
}

/**
 * 화면 읽기 프로그램용 "처리 중…" 알림. 버튼 안의 상태 영역은 읽히지 않을 수 있어 버튼 밖에 늘 붙여 둔다(보이지 않음).
 * 확인창(aria-modal)이 열려 있으면 밖의 영역은 가려지므로 확인창 안에도 하나 둔다.
 */
export function PendingAnnouncer({ phase }: { phase: PendingPhase }) {
  const t = useT();
  return (
    <span role="status" aria-live="polite" className="sr-only">
      {phase === "idle" ? "" : t("auth.processing")}
    </span>
  );
}

/**
 * 한 요청이 10초 넘게 안 끝나면 화면 아래에 뜨는 "응답이 늦어요". 다시 시도는 부르는 쪽 몫이다 — onRetry 가 있을 때만 버튼을 보인다.
 * 답이 저장됐다고 약속하지 않는다(기기에 모아 다시 보내기는 다른 조각). 알림 자리는 늘 두어 화면 읽기 프로그램이 읽게 한다. 누를 것이 없으면 탭을 막지 않게 아래 버튼으로 통과시킨다.
 */
export function SlowToast({ show, onRetry }: { show: boolean; onRetry?: () => void }) {
  const t = useT();
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[60] mx-auto max-w-md">
      {show && (
        <div className={`${onRetry ? "pointer-events-auto" : ""} flex items-center justify-between gap-3 rounded-2xl bg-[#16181d] px-4 py-3.5 text-white shadow-lg dark:bg-[#2a2d35]`}>
          <span className="min-w-0 break-words text-sm leading-normal">{t("feedback.slow")}</span>
          {onRetry && (
            <button type="button" className="shrink-0 text-sm font-bold text-[#93c5fd]" onClick={onRetry}>
              {t("feedback.retry")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
