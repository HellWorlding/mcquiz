"use client";
import { useSyncExternalStore } from "react";
import { navProgress } from "./nav-progress-store";
import { ErrorScene } from "./error-scene/ErrorScene";

/**
 * 504: 앱 안 이동을 시작하고 30초(NAV_STALL_MS)가 지나도 내용이 오지 않으면 화면 전체를 덮는다.
 * Vercel 의 시간 초과 페이지는 바꿀 수 없어서, 우리 진행 막대가 아는 이동만 브라우저에서 센다. 늦게라도 내용이 오면 저절로 걷힌다.
 * "다시 시도" 는 멈춘 라우터를 거치지 않게 가려던 주소를 새로 연다(모르면 지금 주소 새로고침).
 */
export function NavStall() {
  const stalled = useSyncExternalStore(navProgress.subscribe, navProgress.isStalled, () => false);
  if (!stalled) return null;
  const again = () => window.location.assign(navProgress.target() ?? window.location.href);
  return (
    <div role="alert" className="fixed inset-0 z-50 overflow-y-auto bg-background px-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="mx-auto w-full max-w-3xl">
        <ErrorScene
          kind="504"
          title="응답이 너무 늦어요"
          body="30초 동안 서버가 답하지 않았어요. 인터넷이 느리거나 서버가 바빠요. 풀던 답은 저장돼 있어요."
          primary={{ label: "다시 시도", onClick: again }}
          secondary={{ label: "처음 화면으로", href: "/", hard: true }}
        />
      </div>
    </div>
  );
}
