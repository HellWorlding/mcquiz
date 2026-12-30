"use client";
import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** 본문 스크롤 잠금 — 여러 대화상자가 겹쳐도 마지막이 닫힐 때만 푼다 */
let locks = 0;
let saved: [string, string] = ["", ""];
function lockScroll(): () => void {
  const { documentElement: html, body } = document;
  if (locks++ === 0) {
    saved = [html.style.overflow, body.style.overflow];
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
  }
  return () => {
    if (--locks === 0) [html.style.overflow, body.style.overflow] = saved;
  };
}

/**
 * 모달·시트 공통(응시 화면·머리 줄 메뉴): 열릴 때 첫 포커스(없으면 상자 자체 — tabIndex=-1), Esc 닫기, Tab 순환(포커스 트랩),
 * 본문 스크롤 잠금, 닫힐 때 포커스 되돌리기.
 */
export function useDialog(open: boolean, onClose: () => void, boxRef: RefObject<HTMLElement | null>, firstRef: RefObject<HTMLElement | null>) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const box = boxRef.current;
    const first = firstRef.current;
    const target = first && !first.hasAttribute("disabled") ? first : (box?.querySelector<HTMLElement>(FOCUSABLE) ?? box);
    target?.focus();
    const unlock = lockScroll();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      const box = boxRef.current;
      if (e.key !== "Tab" || !box) return;
      const els = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (els.length === 0) {
        e.preventDefault();
        box.focus();
        return;
      }
      const first = els[0];
      const last = els[els.length - 1];
      const at = document.activeElement;
      // 상자 자체(tabIndex=-1)에 포커스가 있을 때도 경계 — 제출 중 버튼이 꺼졌다 다시 켜진 경우
      if (e.shiftKey && (at === first || at === box || !box.contains(at))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || at === box || !box.contains(at))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      unlock();
      // 포커스가 이 상자 안이거나 어디에도 없을 때만 되돌린다 — 그사이 다른 대화창(예: 이미 제출 시트)이 포커스를 가져갔으면 빼앗지 않는다
      const now = document.activeElement;
      const box = boxRef.current;
      if (back?.isConnected && (!now || now === document.body || (box && box.contains(now)))) back.focus();
    };
  }, [open, boxRef, firstRef]);
}
