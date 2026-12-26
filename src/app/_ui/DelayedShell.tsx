"use client";
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { navProgress } from "./nav-progress-store";
import { NAV_TIMING, holdRemainingMs, shellDelayMs } from "./nav-timing";

/**
 * 틀(자리표시) 감싸개 — 2026-12-26 결정의 화면 전환 규칙.
 * - 보이기: CSS animation-delay 로 showShellAfterMs 뒤에 나타난다(.shell-delay). 그 전에 내용이 오면 한 번도 보이지 않는다.
 *   이미 이동이 진행 중이면(경로 틀 뒤의 안쪽 틀) 지난 시간만큼 지연을 줄인다.
 * - 최소 노출(최선 노력): 틀이 보인 뒤 minShellVisibleMs 가 되기 전에 내용이 오면, 내려가는 틀의 모양을 복제해
 *   같은 자리에 남은 시간만큼 덮어 둔다(클릭은 통과). 내용 자체를 늦추지는 않는다 — Suspense 가 틀을 내리는 시점은 React 가 정한다.
 * - 떠 있는 동안 위쪽 진행 막대를 계속 움직인다.
 * label 은 화면 읽기 프로그램에 "불러오는 중" 으로 알린다. 한 화면에 하나만 주고, 작은 조각 자리표시는 비운다.
 */
export function DelayedShell({ label, children, className = "" }: { label?: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    const mountedAt = performance.now();
    const delay = shellDelayMs(navProgress.sinceStart());
    // 서버가 그린 값(규칙 그대로)과 다르면 지금 고친다: 이미 기다린 시간만큼 줄인 지연
    if (node && delay !== NAV_TIMING.showShellAfterMs) node.style.setProperty("--shell-delay", `${Math.round(delay)}ms`);
    const release = navProgress.shellMounted();
    return () => {
      release();
      const hold = holdRemainingMs(performance.now() - mountedAt, delay);
      if (node && hold > 0) holdGhost(node, hold);
    };
  }, []);
  return (
    <div
      ref={ref}
      // label 이 없으면 작은 장식 자리표시(같은 화면에 여럿) — 읽어 주지 않는다
      role={label ? "status" : undefined}
      aria-busy={label ? true : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`shell-delay ${className}`}
      style={{ "--shell-delay": `${NAV_TIMING.showShellAfterMs}ms` } as CSSProperties}
    >
      {children}
    </div>
  );
}

/**
 * 복제본의 글자를 DOM 글자가 아닌 CSS(::before content)로 바꾼다. 보이는 모양은 같고,
 * 문서 글자(innerText·찾기·자동 테스트의 글자 찾기)에는 진짜 화면의 글자만 남는다.
 */
function ghostText(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
  for (const text of texts) {
    if (!text.data.trim()) continue;
    const span = document.createElement("span");
    span.setAttribute("data-ghost-text", text.data);
    text.replaceWith(span);
  }
}

/** 내려가는 틀의 복제를 같은 화면 위치에 ms 동안 덮어 둔다. 크기를 못 재면(이미 떨어진 노드) 아무것도 하지 않는다 */
function holdGhost(node: HTMLElement, ms: number) {
  const rect = node.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const ghost = node.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("role");
  ghost.removeAttribute("aria-busy");
  ghost.removeAttribute("aria-label");
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("data-held", "");
  ghostText(ghost);
  Object.assign(ghost.style, {
    position: "fixed",
    top: `${rect.top}px`,
    left: `${rect.left}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: "0",
    zIndex: "40",
    pointerEvents: "none",
    background: "var(--background)",
    boxSizing: "border-box",
    overflow: "hidden",
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(ghost);
  setTimeout(() => {
    ghost.setAttribute("data-leaving", "");
    // 사라지는 전환(150ms, 움직임 줄이기면 0)이 끝난 뒤 뗀다
    setTimeout(() => ghost.remove(), 160);
  }, ms);
}
