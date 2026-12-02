"use client";
import { Markdown, formatOf } from "@/shared/ui/Markdown";
import { useT } from "@/shared/i18n/client";
import type { ExamQuestionView } from "../../domain/mock-exam";

/** 선지 번호 표기 (원래 순서 그대로, D-031 선지 안 섞음) */
export const CIRCLED = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨"];

type Props = {
  number: number;
  question: ExamQuestionView | null;
  selectedOrd: number | null;
  confused: boolean;
  /** retry: 다시 시도하는 중, final: 재시도도 실패 */
  saveFailed: "retry" | "final" | null;
  onSelect: (ord: number) => void;
  onToggleConfused: () => void;
  onClear: () => void;
};

/**
 * 응시 중 문항 한 개. 표시 전용 — 상태는 ExamRunner 가 갖는다.
 * 정답·해설·힌트·근거·단원은 받지도 그리지도 않는다(ME1). 선택 색은 "선택됨" 하나뿐.
 */
export function ExamQuestionCard({ number, question, selectedOrd, confused, saveFailed, onSelect, onToggleConfused, onClear }: Props) {
  const t = useT();
  if (!question) {
    // 문항이 빠진 경우(삭제 등): 안내만, 이동은 ExamRunner 의 ‹ ›
    return (
      <div className="card text-muted">
        <span className="font-bold tabular-nums">{number}.</span> {t("exam.run.missing")}
      </div>
    );
  }
  const fmt = formatOf(question);
  return (
    <div className="card min-w-0">
      <div className="flex items-start gap-2">
        <span className="shrink-0 text-xl font-bold tabular-nums text-muted">{number}.</span>
        <Markdown text={question.prompt} format={fmt} className="min-w-0 flex-1 break-words text-xl font-semibold leading-relaxed" />
      </div>
      <ul className="mt-4 flex flex-col gap-2">
        {question.choices.map((c, i) => {
          const picked = selectedOrd === c.ord;
          return (
            <li key={c.ord}>
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => onSelect(c.ord)}
                className={`flex w-full min-w-0 items-start gap-2 rounded-xl border-2 px-4 py-3 text-left text-lg transition active:scale-[0.99] ${
                  picked ? "border-accent bg-accent-soft" : "border-border bg-card hover:border-accent"
                }`}
              >
                <span className={`shrink-0 font-bold ${picked ? "text-accent" : "text-muted"}`}>{CIRCLED[i] ?? i + 1}</span>
                <span className="min-w-0 flex-1 break-words">
                  <Markdown text={c.text} format={fmt} inline />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={confused}
          onClick={onToggleConfused}
          className={`btn-sm rounded-xl border px-3 py-2 font-semibold ${confused ? "border-warn bg-warn-soft text-warn" : "border-border"}`}
        >
          {confused ? t("exam.run.confused_on") : t("exam.run.confused")}
        </button>
        <button type="button" className="btn-ghost btn-sm" disabled={selectedOrd === null} onClick={onClear}>
          {t("exam.run.clear")}
        </button>
        {saveFailed && <span className="text-sm text-bad">{t(saveFailed === "final" ? "exam.run.save_failed_final" : "exam.run.save_failed")}</span>}
      </div>
    </div>
  );
}
