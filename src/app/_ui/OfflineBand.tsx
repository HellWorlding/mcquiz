"use client";
import { useSyncExternalStore } from "react";
import { useT } from "@/shared/i18n/client";

const subscribe = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

/**
 * 인터넷이 끊기면 화면 맨 위(안전 영역 아래)에 뜨는 얇은 주황 띠 (2026-12-29 시안). 다시 연결되면 사라진다.
 * 본문은 띠 높이만큼만 내려간다. 레이아웃에서 Nav 와 한 상단 고정 묶음에 넣어 스크롤해도 보인다. 서버 그림·첫 그림은 연결됨으로 본다(띠 없음).
 * 고른 답을 저장한다고 약속하지 않는다 — 끊긴 동안의 답을 모아 다시 보내기는 다른 조각(Z3).
 * 색: 밝은 화면 #92400e / #fef3c7 (대비 약 6.4:1), 어두운 화면 #fde68a / #451a03 (대비 약 12:1).
 */
export function OfflineBand() {
  const t = useT();
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  return (
    <div role="status" aria-live="polite">
      {!online && (
        <div className="flex items-center gap-2 bg-[#fef3c7] px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 text-[13px] font-semibold leading-snug text-[#92400e] dark:bg-[#451a03] dark:text-[#fde68a]">
          <svg className="size-4 shrink-0" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 6 a9 9 0 0 1 12 0 M4.5 8.6 a5.5 5.5 0 0 1 7 0 M7 11.2 a2 2 0 0 1 2 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            <line x1="2" y1="14" x2="14" y2="2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <span className="min-w-0 break-words">{t("feedback.offline")}</span>
        </div>
      )}
    </div>
  );
}
