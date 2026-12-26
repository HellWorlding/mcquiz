"use client";
import { useLayoutEffect, useRef, useState, type AnimationEvent, type CSSProperties, type ReactNode } from "react";
import { navProgress } from "./nav-progress-store";
import { SHELL_DELAY_MS, SHELL_SEEN_OPACITY, holdRemainingMs, isTransparentColor } from "./nav-timing";

/**
 * 틀(자리표시) 감싸개 — 2026-12-26 결정의 화면 전환 규칙.
 * - 보이기: CSS animation-delay(SHELL_DELAY_MS, .shell-delay)가 지나야 나타난다. 그 전에 내용이 오면 한 번도 보이지 않는다.
 *   지연은 틀이 놓인 순간부터 센다: React 가 틀이 놓인 뒤 300ms 전에는 내용을 공개하지 않으므로(nav-timing.REACT_REVEAL_THROTTLE_MS),
 *   누른 순간부터 세어 지연을 줄이면 빠른 내용도 틀이 막 나타난 순간에 도착해 번쩍인다. 서버가 그린 값을 클라이언트가 고치지 않는다.
 * - 이어 보이기: 같은 이동에서 이미 보이던 틀이 방금 내려갔으면(경로 틀 → 안쪽 틀) 빈칸 없이 바로 보인다(data-instant).
 * - 최소 노출(최선 노력): 내려가는 순간 틀의 실제 불투명도를 읽어, 보였는데(SHELL_SEEN_OPACITY 이상) minShellVisibleMs 가 안 됐으면
 *   틀의 복제본을 같은 자리에 그 불투명도 그대로 남은 시간만큼 덮어 둔다(클릭은 통과). 내용 자체를 늦추지는 않는다.
 * - 떠 있는 동안 위쪽 진행 막대를 계속 움직인다.
 * label 은 틀이 실제로 보인 뒤에만 화면 읽기 프로그램에 "불러오는 중" 으로 알린다(투명한 동안은 aria-hidden).
 * 한 화면에 하나만 주고, 작은 조각 자리표시는 비운다.
 */
export function DelayedShell({ label, children, className = "" }: { label?: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  /** 나타나기 시작한 시각 (animationstart). 아직 지연 중이면 null */
  const appearedAt = useRef<number | null>(null);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node && navProgress.shellSeen()) {
      node.setAttribute("data-instant", "");
      appearedAt.current = performance.now();
    }
    const release = navProgress.shellMounted();
    return () => {
      release();
      if (!node) return;
      const opacity = currentOpacity(node);
      // 보이던 틀이 내려간다: 같은 커밋에 뜨는 안쪽 틀은 바로 이어서 보인다
      if (opacity >= SHELL_SEEN_OPACITY) navProgress.markShellSeen();
      const since = appearedAt.current;
      const hold = holdRemainingMs(opacity, since === null ? null : performance.now() - since);
      if (hold > 0) holdGhost(node, hold, opacity);
    };
  }, []);
  const onAnimationStart = (e: AnimationEvent<HTMLDivElement>) => {
    // 안쪽 .skeleton 의 반짝임 애니메이션도 올라오므로 이 틀의 나타나기만 본다
    if (e.target !== e.currentTarget || e.animationName !== "shell-appear") return;
    appearedAt.current ??= performance.now();
    setShown(true);
  };
  const announce = !!label && shown;
  return (
    <div
      ref={ref}
      // label 이 없으면 작은 장식 자리표시(같은 화면에 여럿) — 읽어 주지 않는다
      role={announce ? "status" : undefined}
      aria-busy={announce ? true : undefined}
      aria-label={announce ? label : undefined}
      aria-hidden={announce ? undefined : true}
      className={`shell-delay ${className}`}
      style={{ "--shell-delay": `${SHELL_DELAY_MS}ms` } as CSSProperties}
      onAnimationStart={onAnimationStart}
    >
      {children}
    </div>
  );
}

/** 지금 그려진 불투명도 (CSS 애니메이션 진행 반영). 못 읽으면 0 = 보이지 않은 것으로 본다 */
function currentOpacity(node: HTMLElement): number {
  const v = Number.parseFloat(getComputedStyle(node).opacity);
  return Number.isFinite(v) ? v : 0;
}

/** 틀 뒤에 칠해진 바탕색 (가장 가까운 불투명 조상). 카드 안의 작은 자리표시 복제본이 바탕색 네모로 튀지 않게 */
function backgroundBehind(node: HTMLElement): string {
  for (let el: HTMLElement | null = node; el; el = el.parentElement) {
    const c = getComputedStyle(el).backgroundColor;
    if (!isTransparentColor(c)) return c;
  }
  return "var(--background)";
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

/** 내려가는 틀의 복제를 같은 화면 위치에 지금 불투명도 그대로 ms 동안 덮어 둔다. 크기를 못 재면(이미 떨어진 노드) 아무것도 하지 않는다 */
function holdGhost(node: HTMLElement, ms: number, opacity: number) {
  const rect = node.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const ghost = node.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("role");
  ghost.removeAttribute("aria-busy");
  ghost.removeAttribute("aria-label");
  ghost.setAttribute("aria-hidden", "true");
  ghost.removeAttribute("data-instant");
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
    background: backgroundBehind(node),
    opacity: String(opacity),
    boxSizing: "border-box",
    overflow: "hidden",
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(ghost);
  setTimeout(() => {
    ghost.style.opacity = "0";
    // 사라지는 전환(150ms, 움직임 줄이기면 0)이 끝난 뒤 뗀다
    setTimeout(() => ghost.remove(), 160);
  }, ms);
}
