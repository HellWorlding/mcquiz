"use client";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { navProgress } from "./nav-progress-store";
import { ErrorScene } from "./error-scene/ErrorScene";

const TITLE = "응답이 너무 늦어요";

/**
 * 504 덮개 (NavStall 이 멈췄을 때만 불러온다). body 바로 아래에 그려 나머지 화면을 inert 로 막고(걷히면 되돌림) 제목으로 포커스를 옮긴다.
 * z 는 진행 막대(60)·대화창·모달(50)보다 위. 덮개 안의 링크는 진행 막대가 이동으로 세지 않는다(data-nav-stall) — 누르면 덮개를 걷지 않고 바로 새로 연다.
 * "다시 시도" 는 멈춘 라우터를 거치지 않게 가려던 주소를 새로 연다(모르면 지금 주소 새로고침).
 */
export default function StallOverlay() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const me = ref.current;
    if (!me) return;
    const others = [...document.body.children].filter((el): el is HTMLElement => el !== me && el instanceof HTMLElement && !el.inert);
    for (const el of others) el.inert = true;
    const heading = me.querySelector("h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
    return () => {
      for (const el of others) el.inert = false;
    };
  }, []);
  const again = () => window.location.assign(navProgress.target() ?? window.location.href);
  return createPortal(
    <div ref={ref} data-nav-stall="" role="dialog" aria-modal="true" aria-label={TITLE} className="fixed inset-0 z-[70] overflow-y-auto bg-background px-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="mx-auto w-full max-w-3xl">
        <ErrorScene
          kind="504"
          title={TITLE}
          body="30초 동안 서버가 답하지 않았어요. 인터넷이 느리거나 서버가 바빠요. 다시 시도하면 가려던 화면을 새로 열어요."
          primary={{ label: "다시 시도", onClick: again }}
          secondary={{ label: "처음 화면으로", href: "/", hard: true }}
        />
      </div>
    </div>,
    document.body,
  );
}
