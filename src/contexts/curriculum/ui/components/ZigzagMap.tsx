import Link from "next/link";
import type { ReactNode } from "react";
import { roadmapLayout, ROADMAP_WIDTH } from "../../domain/roadmap";
import { Medal } from "@/shared/ui/Medal";

/**
 * 지그재그 지도 칸 하나. 로드맵 지도(레슨 칸)와 키워드 요약 목차(단원 칸)가 같이 쓴다.
 * tone: open = 누를 수 있는 칸(파란 테), done = 메달, draft = 점선(편집자에게만 보이는 초안), off = 흐린 칸(누를 수 없음 — 요약 없는 단원).
 * href 가 null 이면 off 처럼 링크 없이 그린다. label = 칸 위에 띄우는 묶음 이름(단원이 바뀌는 첫 칸, 2줄까지)
 */
export type ZigzagStop = {
  key: string;
  title: string;
  label: string | null;
  href: string | null;
  tone: "open" | "done" | "draft" | "off";
  /** 화면 읽기 프로그램용 칸 이름 (번호·상태 포함) */
  ariaLabel: string;
  /** 이름표 앞에 붙일 작은 배지 (초안 등) */
  badge?: ReactNode;
  /** 이름표 아래 작은 한 줄 (키워드 요약 목차의 "키워드 12 · ★ 3"). 화면 읽기 프로그램용 글은 ariaLabel 에 넣는다 */
  meta?: string;
};

const CIRCLE: Record<ZigzagStop["tone"], string> = {
  done: "bg-transparent",
  draft: "border-4 border-dashed border-muted bg-card text-muted",
  open: "border-4 border-accent bg-card text-accent hover:bg-accent-soft",
  off: "border-4 border-border bg-card text-muted opacity-50",
};

/**
 * 한 줄 3칸, 줄마다 왼쪽 → 오른쪽(1 2 3 / 4 5 6)으로 칸이 놓이고 길이 지그재그로 잇는다. 잠금 없음 — 누를 수 있는 칸은 어느 것이든 바로 간다.
 * 이름표는 칸 아래(3줄까지). 칸이 수십 개라 미리 읽기(prefetch)는 끈다.
 */
export function ZigzagMap({ stops, label }: { stops: ZigzagStop[]; label: string }) {
  const layout = roadmapLayout(stops.map((s) => ({ title: s.title, label: s.label, draft: s.tone === "draft", meta: Boolean(s.meta) })));
  return (
    <div className="card mx-auto w-full max-w-md overflow-hidden p-0">
      <svg viewBox={`0 0 ${ROADMAP_WIDTH} ${layout.height}`} className="block h-auto w-full" role="group" aria-label={label}>
        <path d={layout.pathD} fill="none" strokeWidth="14" strokeLinecap="round" className="stroke-border" />
        <path d={layout.pathD} fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray="2 10" className="stroke-card" />
        {layout.nodes.map((n) => {
          const s = stops[n.index];
          const circle = `flex size-14 items-center justify-center rounded-full text-lg font-bold ${CIRCLE[s.href ? s.tone : "off"]}`;
          const face = s.tone === "done" ? <Medal /> : n.index + 1;
          const name = (
            <>
              {s.badge}
              {/* 배경은 글자가 있는 줄에만 — 상자 전체에 깔면 줄바꿈된 제목이 옆 길을 가린다 */}
              <span className="rounded bg-card/90 box-decoration-clone">{s.title}</span>
            </>
          );
          const nameClass = "mx-auto line-clamp-3 w-fit max-w-full break-keep break-anywhere px-1 text-center text-sm font-medium leading-tight";
          return (
            <g key={s.key}>
              {s.label && (
                <foreignObject x={n.x - 63} y={n.y - 63} width={126} height={32}>
                  <div className="flex h-full items-end justify-center">
                    <p className="line-clamp-2 max-w-full break-keep break-anywhere rounded-lg bg-card px-1 text-center text-xs font-semibold text-accent">{s.label}</p>
                  </div>
                </foreignObject>
              )}
              <foreignObject x={n.x - 28} y={n.y - 28} width={56} height={56}>
                {s.href ? (
                  <Link href={s.href} prefetch={false} aria-label={s.ariaLabel} className={circle}>
                    {face}
                  </Link>
                ) : (
                  <span role="link" aria-disabled="true" aria-label={s.ariaLabel} className={`${circle} cursor-not-allowed`}>
                    {face}
                  </span>
                )}
              </foreignObject>
              <foreignObject x={n.x - 63} y={n.y + 32} width={126} height={s.meta ? 72 : 54}>
                {s.href ? (
                  <Link href={s.href} prefetch={false} tabIndex={-1} aria-hidden="true" className={`${nameClass} hover:text-accent`}>
                    {name}
                  </Link>
                ) : (
                  <span aria-hidden="true" className={`${nameClass} text-muted`}>
                    {name}
                  </span>
                )}
                {s.meta && (
                  <p aria-hidden="true" className="mt-0.5 truncate px-1 text-center text-xs leading-tight text-muted">
                    {s.meta}
                  </p>
                )}
              </foreignObject>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
