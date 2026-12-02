"use client";
import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * 응시 화면의 모달·시트 공통: 열릴 때 첫 포커스, Esc 닫기, Tab 순환(포커스 트랩), 본문 스크롤 잠금, 닫힐 때 포커스 되돌리기.
 */
export function useDialog(open: boolean, onClose: () => void, boxRef: RefObject<HTMLElement | null>, firstRef: RefObject<HTMLElement | null>) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    firstRef.current?.focus();
    const { documentElement: html, body } = document;
    const prev = [html.style.overflow, body.style.overflow] as const;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      const box = boxRef.current;
      if (e.key !== "Tab" || !box) return;
      const els = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (els.length === 0) return;
      const first = els[0];
      const last = els[els.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || !box.contains(at))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !box.contains(at))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      html.style.overflow = prev[0];
      body.style.overflow = prev[1];
      if (back?.isConnected) back.focus();
    };
  }, [open, boxRef, firstRef]);
}
