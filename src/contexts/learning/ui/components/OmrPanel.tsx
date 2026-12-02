"use client";
import { useEffect, useRef } from "react";
import { useT } from "@/shared/i18n/client";
import { omrScrollStart } from "../../domain/mock-exam";
import { CIRCLED } from "./ExamQuestionCard";

/** 보이는 높이 20행, 5문항 묶음. 버블 수는 시험지 최대 선지 수(4~5, 팀장 결정) */
export function omrBubbleCount(choiceCounts: readonly number[]): number {
  return Math.min(5, Math.max(4, ...choiceCounts));
}
export const OMR_VISIBLE_ROWS = 20;
export const OMR_BLOCK = 5;
/** 한 행 높이(px). 클래스 h-6 과 같아야 한다 — 보이는 높이·스크롤 위치 계산에 쓴다 */
const ROW_PX = 24;

/** choiceCount: 그 문항 선지 수(빠진 문항 0) — 넘는 버블은 비활성 */
export type OmrRow = { number: number; selectedPos: number | null; choiceCount: number; confused: boolean; saveFailed: boolean };

type Props = {
  rows: OmrRow[];
  bubbles: number;
  currentIndex: number;
  answeredCount: number;
  /** 버블을 누름: 그 문항으로 이동 + pos(1..4)번 선택 */
  onPick: (index: number, pos: number) => void;
  /** 번호를 누름: 그 문항으로 이동만 */
  onJump: (index: number) => void;
};

/** PC 답안지(OMR). 표시 전용 — 답안 상태는 ExamRunner 하나에서 온다(ME8) */
export function OmrPanel({ rows, bubbles, currentIndex, answeredCount, onPick, onJump }: Props) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const total = rows.length;

  // 현재 문항이 든 5문항 묶음이 패널 가운데 오도록 (현재 문항은 항상 보인다)
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const start = omrScrollStart(currentIndex, total, OMR_VISIBLE_ROWS, OMR_BLOCK);
    box.scrollTo({ top: start * ROW_PX, behavior: "smooth" });
  }, [currentIndex, total]);

  return (
    <div className="card p-3">
      <div className="mb-2 flex items-center justify-between text-xs text-muted">
        <span>{t("exam.run.sheet")}</span>
        <span className="tabular-nums">
          {answeredCount}/{total}
        </span>
      </div>
      <div ref={boxRef} className="overflow-y-auto overscroll-contain" style={{ maxHeight: OMR_VISIBLE_ROWS * ROW_PX }}>
        {rows.map((r, i) => {
          const current = i === currentIndex;
          const blockEnd = (i + 1) % OMR_BLOCK === 0 && i + 1 < total;
          return (
            <div
              key={r.number}
              aria-current={current ? "step" : undefined}
              className={`flex h-6 items-center gap-1 rounded-md px-1 ${blockEnd ? "rounded-b-none border-b border-border" : ""} ${current ? "bg-accent-soft" : ""}`}
            >
              <button
                type="button"
                onClick={() => onJump(i)}
                className={`w-8 shrink-0 text-right text-xs font-semibold tabular-nums ${r.saveFailed ? "text-bad" : current ? "text-accent" : "text-muted"}`}
              >
                {r.number}
              </button>
              <span className="w-3 shrink-0 text-center text-[10px] font-bold text-warn">{r.confused ? "?" : ""}</span>
              {Array.from({ length: bubbles }, (_, k) => {
                const pos = k + 1;
                const on = r.selectedPos === pos;
                const off = pos > r.choiceCount;
                return (
                  <button
                    key={pos}
                    type="button"
                    aria-label={`${r.number} ${CIRCLED[k]}`}
                    aria-pressed={on}
                    aria-disabled={off || undefined}
                    onClick={() => !off && onPick(i, pos)}
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-base leading-none transition ${
                      on ? "bg-accent font-bold text-white" : off ? "cursor-default text-muted opacity-30" : "text-muted hover:text-accent"
                    }`}
                  >
                    {CIRCLED[k]}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
