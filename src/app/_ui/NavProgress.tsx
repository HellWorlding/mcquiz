"use client";
import { useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import { navProgress } from "./nav-progress-store";
import { isInternalNavigation } from "./nav-timing";

/**
 * 화면 위쪽의 얇은 진행 막대 (2026-12-26 결정). 앱 안 링크를 누르는 순간 움직이기 시작하고,
 * 주소가 바뀌고 틀(DelayedShell)도 모두 내려가면 끝까지 차오른 뒤 사라진다.
 * 링크마다 useLinkStatus 를 달지 않고 문서의 누르기(capture)와 주소 변화를 본다 — 의존성 추가 없음.
 * 움직임 줄이기(prefers-reduced-motion)에서는 차오르는 움직임 없이 가만히 있는 막대만 보인다(globals.css).
 * useSearchParams 를 쓰므로 루트 레이아웃에서 Suspense 안에 둔다.
 */
export function NavProgress() {
  const t = useT();
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const active = useSyncExternalStore(navProgress.subscribe, navProgress.isActive, () => false);

  useEffect(() => {
    navProgress.routeChanged();
  }, [pathname, search]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement)) return;
      const go = isInternalNavigation({
        button: e.button,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        target: a.getAttribute("target"),
        download: a.hasAttribute("download"),
        href: a.href,
        current: window.location.href,
      });
      if (go) navProgress.start(a.getAttribute("data-shell-title"));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return (
    <div className="nav-progress" data-state={active ? "running" : "done"} role="progressbar" aria-hidden={!active} aria-label={t("common.navigating")}>
      <span />
    </div>
  );
}
