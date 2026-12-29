"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import { navProgress } from "./nav-progress-store";
import { NAV_START_EVENT, isInternalNavigation } from "./nav-timing";

/**
 * 화면 위쪽의 얇은 진행 막대 (2026-12-26 결정). 앱 안 링크를 누르는 순간 움직이기 시작하고,
 * 주소가 바뀌고 틀(DelayedShell)도 모두 내려가면 끝까지 차오른 뒤 사라진다.
 * 링크마다 useLinkStatus 를 달지 않고 문서의 누르기(capture)와 주소 변화를 본다 — 의존성 추가 없음.
 * 움직임 줄이기(prefers-reduced-motion)에서는 차오르는 움직임 없이 가만히 있는 막대만 보인다(globals.css).
 * useSearchParams 를 쓰므로 루트 레이아웃에서 Suspense 안에 둔다.
 *
 * 링크가 아닌 이동도 바로 시작한다:
 * - 뒤로·앞으로 가기(popstate). #만 바뀐 것은 이동이 아니다.
 * - 컨텍스트 화면의 router.push: 부르기 직전에 window 로 NAV_START_EVENT 를 보낸다(detail.title 은 선택).
 *   컨텍스트는 app/_ui 를 import 할 수 없어서(경계 규칙) 문서 이벤트 이름으로만 약속한다 — data-shell-title 과 같은 방식.
 */

export function NavProgress() {
  const t = useT();
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const active = useSyncExternalStore(navProgress.subscribe, navProgress.isActive, () => false);

  const here = useRef("");
  useEffect(() => {
    here.current = `${pathname}?${search}`;
    navProgress.routeChanged();
  }, [pathname, search]);

  useEffect(() => {
    const onPop = () => {
      // popstate 때 주소는 이미 새 주소다. 경로·검색어가 그대로면(#만 바뀜) 화면 이동이 아니다
      const to = `${window.location.pathname}?${new URLSearchParams(window.location.search).toString()}`;
      if (to !== here.current) navProgress.start(null, window.location.href);
    };
    const onStart = (e: Event) => {
      const title = e instanceof CustomEvent && typeof e.detail?.title === "string" ? e.detail.title : null;
      navProgress.start(title);
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener(NAV_START_EVENT, onStart);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener(NAV_START_EVENT, onStart);
    };
  }, []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement)) return;
      // 504 덮개 안의 링크는 문서를 새로 연다 — 이동으로 세면 덮개가 먼저 걷혀 멈춘 화면이 비친다
      if (a.closest("[data-nav-stall]")) return;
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
      if (go) navProgress.start(a.getAttribute("data-shell-title"), a.href);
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
