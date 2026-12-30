"use client";
import { useRef } from "react";
import { useT } from "@/shared/i18n/client";
import { OmrPanel, type OmrRow } from "./OmrPanel";
import { useDialog } from "@/shared/ui/use-dialog";

type Props = {
  open: boolean;
  onClose: () => void;
  rows: OmrRow[];
  bubbles: number;
  currentIndex: number;
  answeredCount: number;
  onPick: (index: number, pos: number) => void;
  onJump: (index: number) => void;
};

/**
 * 모바일(md 미만) 답안지: 아래에서 올라오는 시트(D-031 Q14). 시트 안 OMR 만 스크롤, 본문은 잠근다.
 * 버블을 고르면 열린 채(연속 체크), 번호를 누르면 그 문항으로 가며 닫힌다.
 */
export function ExamOmrSheet({ open, onClose, onJump, ...omr }: Props) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useDialog(open, onClose, boxRef, closeRef);
  return (
    <div className={`fixed inset-0 z-50 transition-[visibility] duration-200 md:hidden ${open ? "visible" : "invisible"}`} inert={!open}>
      <div className={`absolute inset-0 bg-black/40 transition-opacity duration-200 ${open ? "opacity-100" : "opacity-0"}`} onClick={onClose} />
      <div
        ref={boxRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="exam-sheet-title"
        className={`absolute inset-x-0 bottom-0 flex max-h-[85dvh] flex-col rounded-t-2xl border-t outline-none border-border bg-background px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg transition-transform duration-200 ${open ? "translate-y-0" : "translate-y-full"}`}
      >
        <div aria-hidden className="mx-auto mb-2 h-1.5 w-10 shrink-0 rounded-full bg-border" />
        <div className="mb-2 flex shrink-0 items-center justify-between">
          <h2 id="exam-sheet-title" className="font-bold tabular-nums">
            {t("exam.run.sheet_progress", { done: omr.answeredCount, total: omr.rows.length })}
          </h2>
          <button ref={closeRef} type="button" className="btn-ghost btn-sm text-lg leading-none" aria-label={t("common.close")} onClick={onClose}>
            ×
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <OmrPanel
            {...omr}
            size="lg"
            hideHeader
            onJump={(i) => {
              onJump(i);
              onClose();
            }}
          />
        </div>
      </div>
    </div>
  );
}
