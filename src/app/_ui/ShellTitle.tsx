"use client";
import { useState } from "react";
import { navProgress } from "./nav-progress-store";

/**
 * 틀의 제목: 이번 이동에서 누른 링크가 data-shell-title 로 알려 준 이름. 없으면(주소로 바로 열기·다른 링크) 회색 막대.
 * 처음 그릴 때 한 번만 읽는다. 서버가 그린 틀(처음 열기)에는 누른 링크가 없으므로 서버·클라이언트가 같은 막대를 그린다.
 */
export function ShellTitle() {
  const [title] = useState(() => (typeof window === "undefined" ? null : navProgress.title()));
  if (!title) return <div className="skeleton h-8 w-40 rounded-lg" />;
  // h1 이 아니라 같은 모양의 div: 제목 역할은 진짜 화면만 갖는다
  return <div className="min-w-0 break-keep break-anywhere text-2xl font-bold">{title}</div>;
}
