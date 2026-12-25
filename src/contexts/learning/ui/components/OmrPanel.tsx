"use client";
import { useEffect, useRef } from "react";
import { useT } from "@/shared/i18n/client";
import { omrScrollStart } from "../../domain/mock-exam";
import { CIRCLED } from "./ExamQuestionCard";

/** 보이는 높이 20행, 5문항 묶음. 버블 수는 시험지 최대 선지 수(최소 4, 최대 10 — 선지 2~10개) */
export function omrBubbleCount(choiceCounts: readonly number[]): number {
  return Math.min(10, Math.max(4, ...choiceCounts));
}
export const OMR_VISIBLE_ROWS = 20;
export const OMR_BLOCK = 5;
/**
 * 크기별 치수. rowPx 는 행 클래스(h-6 / h-10 / h-20)와 같아야 한다 — 보이는 높이·스크롤 위치 계산에 쓴다.
 * md: PC 패널(20행, 한 줄 — 선지가 많으면 패널이 넓어진다). lg: 모바일 시트(행 40px·버블 32px, 터치용), 시트 높이에 맞게 12행.
 * lg 는 버블이 LG_ONE_LINE 개를 넘으면 두 줄로 접는다(390px 폭에 한 줄로 6개까지 들어간다) — 행 80px, 6행.
 */
const SIZES = {
  md: { rowPx: 24, visible: OMR_VISIBLE_ROWS, row: "h-6 gap-1", num: "w-8 text-xs", mark: "w-3 text-[10px]", bubble: "h-5 w-5 text-base" },
  lg: { rowPx: 40, visible: 12, row: "h-10 gap-1.5", num: "w-10 text-sm", mark: "w-4 text-xs", bubble: "h-8 w-8 text-2xl" },
  lg2: { rowPx: 80, visible: 6, row: "h-20 gap-1.5", num: "w-10 text-sm", mark: "w-4 text-xs", bubble: "h-8 w-8 text-2xl" },
} as const;
const LG_ONE_LINE = 6;

/** selectedPositions: 고른 선지 위치들(1..), 복수 정답 문항은 여럿. choiceCount: 그 문항 선지 수(빠진 문항 0) — 넘는 버블은 비활성 */
export type OmrRow = { number: number; selectedPositions: readonly number[]; choiceCount: number; confused: boolean; saveFailed: boolean };

type Props = {
  rows: OmrRow[];
  bubbles: number;
  currentIndex: number;
  answeredCount: number;
  /** 버블을 누름: 그 문항으로 이동 + pos(1..)번 고르기·해제 (문항 카드와 같은 규칙) */
  onPick: (index: number, pos: number) => void;
  /** 번호를 누름: 그 문항으로 이동만 */
  onJump: (index: number) => void;
  /** md(기본, PC 패널) | lg(모바일 시트, 큰 터치 영역) */
  size?: "md" | "lg";
  /** 머리("답안지 k/N") 숨김 — 시트처럼 바깥에 제목이 있을 때 */
  hideHeader?: boolean;
};

/** PC 답안지(OMR). 표시 전용 — 답안 상태는 ExamRunner 하나에서 온다(ME8) */
export function OmrPanel({ rows, bubbles, currentIndex, answeredCount, onPick, onJump, size = "md", hideHeader = false }: Props) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const total = rows.length;
  const twoLines = size === "lg" && bubbles > LG_ONE_LINE;
  const z = SIZES[twoLines ? "lg2" : size];

  // 현재 문항이 든 5문항 묶음이 패널 가운데 오도록 (현재 문항은 항상 보인다)
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const start = omrScrollStart(currentIndex, total, z.visible, OMR_BLOCK);
    box.scrollTo({ top: start * z.rowPx, behavior: "smooth" });
  }, [currentIndex, total, z]);

  return (
    <div className="card p-3">
      {!hideHeader && (
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>{t("exam.run.sheet")}</span>
          <span className="tabular-nums">
            {answeredCount}/{total}
          </span>
        </div>
      )}
      <div ref={boxRef} className="overflow-y-auto overscroll-contain" style={{ maxHeight: z.visible * z.rowPx }}>
        {rows.map((r, i) => {
          const current = i === currentIndex;
          const blockEnd = (i + 1) % OMR_BLOCK === 0 && i + 1 < total;
          return (
            <div
              key={r.number}
              aria-current={current ? "step" : undefined}
              className={`flex ${z.row} items-center rounded-md px-1 ${blockEnd ? "rounded-b-none border-b border-border" : ""} ${current ? "bg-accent-soft" : ""}`}
            >
              <button
                type="button"
                onClick={() => onJump(i)}
                className={`${z.num} shrink-0 self-stretch text-right font-semibold tabular-nums ${r.saveFailed ? "text-bad" : current ? "text-accent" : "text-muted"}`}
              >
                {r.number}
              </button>
              <span className={`${z.mark} shrink-0 text-center font-bold text-warn`}>{r.confused ? "?" : ""}</span>
              {/* 두 줄일 때만 버블을 격자(7·8개 4칸, 9·10개 5칸)로 묶는다. 한 줄이면 contents 라 지금 배치 그대로 */}
              <div className={twoLines ? `grid ${bubbles <= 8 ? "grid-cols-4" : "grid-cols-5"} gap-x-1.5 gap-y-1` : "contents"}>
                {Array.from({ length: bubbles }, (_, k) => {
                  const pos = k + 1;
                  const on = r.selectedPositions.includes(pos);
                  const off = pos > r.choiceCount;
                  return (
                    <button
                      key={pos}
                      type="button"
                      aria-label={`${r.number} ${CIRCLED[k]}`}
                      aria-pressed={on}
                      aria-disabled={off || undefined}
                      onClick={() => !off && onPick(i, pos)}
                      className={`flex ${z.bubble} shrink-0 items-center justify-center rounded-full leading-none transition ${
                        on ? "bg-accent font-bold text-white" : off ? "cursor-default text-muted opacity-30" : "text-muted hover:text-accent"
                      }`}
                    >
                      {CIRCLED[k]}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
