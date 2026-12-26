"use client";
import { useState, useSyncExternalStore } from "react";
import { navProgress } from "./nav-progress-store";

const noSubscribe = () => () => {};

/**
 * 틀의 제목: 이번 이동에서 누른 링크가 data-shell-title 로 알려 준 이름. 없으면(주소로 바로 열기·다른 링크) 회색 막대.
 * 처음 그릴 때 한 번만 읽는다(이후 다른 이동이 시작돼도 이 틀의 제목은 그대로).
 * 하이드레이션 때는 서버와 같은 회색 막대를 먼저 그린다(useSyncExternalStore 의 서버 값 null): 서버가 그린 틀이 아직
 * 하이드레이션 전일 때 링크를 누르면 클라이언트 첫 그리기가 제목 글자를 내어 서버 HTML 과 어긋났다. 하이드레이션 뒤 곧 제목으로 바뀐다.
 * 클라이언트에서 처음 그리는 틀(앱 안 이동)은 처음부터 제목을 그린다.
 */
export function ShellTitle() {
  const [captured] = useState(() => (typeof window === "undefined" ? null : navProgress.title()));
  const title = useSyncExternalStore(
    noSubscribe,
    () => captured,
    () => null,
  );
  if (!title) return <div className="skeleton h-8 w-40 rounded-lg" />;
  // h1 이 아니라 같은 모양의 div: 제목 역할은 진짜 화면만 갖는다
  return <div className="min-w-0 break-keep break-anywhere text-2xl font-bold">{title}</div>;
}
