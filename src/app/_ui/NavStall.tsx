"use client";
import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";
import { navProgress } from "./nav-progress-store";

/** 덮개(그림·글꼴 포함)는 실제로 멈췄을 때만 받는다 — 평소 페이지 묶음에는 오류 화면이 들어가지 않는다 */
const StallOverlay = dynamic(() => import("./StallOverlay"), { ssr: false });

/**
 * 504: 앱 안 이동을 시작하고 30초(NAV_STALL_MS)가 지나도 내용이 오지 않으면 화면 전체를 덮는다.
 * Vercel 의 시간 초과 페이지는 바꿀 수 없어서, 우리 진행 막대가 아는 이동만 브라우저에서 센다. 늦게라도 내용이 오면 저절로 걷힌다.
 */
export function NavStall() {
  const stalled = useSyncExternalStore(navProgress.subscribe, navProgress.isStalled, () => false);
  return stalled ? <StallOverlay /> : null;
}
