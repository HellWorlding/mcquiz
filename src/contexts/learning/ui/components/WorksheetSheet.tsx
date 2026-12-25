import type { ReactNode } from "react";
import Link from "next/link";
import { Markdown } from "@/shared/ui/Markdown";
import { getT } from "@/shared/i18n/server";
import { unitLabel } from "@/shared/labels";
import { correctOrds, type PrintQuestion, type Unit } from "@/contexts/catalog";
import type { Worksheet } from "../../application/worksheet";
import { answerCells, circled, circledList, unitHeadingFlags, WORKSHEET_LIMIT, WORKSHEET_MODES, type WorksheetMode } from "../../domain/worksheet";

const MODE_KEY = { questions: "worksheet.mode_questions", answers: "worksheet.mode_answers", explanations: "worksheet.mode_explanations" } as const;

/** 정답 선지 ord 들 (선지의 isCorrect, 복수 정답). 옛 모양(isCorrect 없음)이면 correctChoice 하나 */
function answerOrds(q: PrintQuestion): number[] {
  if (q.choices.some((c) => typeof c.isCorrect === "boolean")) return correctOrds(q.choices);
  return q.correctChoice === null ? [] : [q.correctChoice];
}

/** "상위 › 하위" 단원 라벨 */
function unitTitle(units: Unit[], id: string): string {
  const u = units.find((x) => x.id === id);
  if (!u) return "";
  const parent = u.parentId ? units.find((x) => x.id === u.parentId) : null;
  return parent ? `${parent.title} › ${unitLabel(u.no, u.title)}` : unitLabel(u.no, u.title);
}

/**
 * 문제지 인쇄 화면 (/learn/practice/[id]/print). 문제 → (정답표 | 정답·해설) 은 새 쪽부터.
 * 선지는 저장된 순서 그대로(섞지 않는다). 위의 줄은 화면에서만 보인다. 인쇄 단추는 page 가 슬롯으로 넣는다(다른 컨텍스트의 ui 를 직접 import 하지 않는다)
 */
export async function WorksheetSheet({ subjectName, subjectId, unitsParam, mode, sheet, printButton }: { subjectName: string; subjectId: string; unitsParam: string; mode: WorksheetMode; sheet: Worksheet; printButton: ReactNode }) {
  const t = await getT();
  const qs = sheet.questions;
  const flags = unitHeadingFlags(qs.map((q) => q.unitId));
  const href = (m: WorksheetMode) => `/learn/practice/${subjectId}/print?${new URLSearchParams({ ...(unitsParam ? { units: unitsParam } : {}), mode: m }).toString()}`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 print:hidden">
        <div className="flex items-center justify-between gap-2">
          <Link href={`/learn/practice/${subjectId}`} className="text-sm text-accent">
            {t("print.back")}
          </Link>
          {printButton}
        </div>
        <nav className="flex flex-wrap gap-2" aria-label={t("worksheet.heading")}>
          {WORKSHEET_MODES.map((m) => (
            <Link
              key={m}
              href={href(m)}
              replace
              aria-current={m === mode ? "page" : undefined}
              className={`rounded-full border px-3 py-1 text-sm ${m === mode ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
            >
              {t(MODE_KEY[m])}
            </Link>
          ))}
        </nav>
        <p className="text-sm text-muted">{t("print.hint")}</p>
        {sheet.truncated && <p role="status" className="card text-warn">{t("worksheet.truncated", { total: sheet.total, limit: WORKSHEET_LIMIT })}</p>}
      </div>

      <header className="flex flex-col gap-1">
        <p className="text-sm text-muted">{t("worksheet.heading")} · {t("worksheet.count", { n: qs.length })}</p>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{subjectName}</h1>
      </header>

      {qs.length === 0 && <p className="card text-center text-muted">{t("worksheet.empty")}</p>}

      <section aria-label={t("worksheet.mode_questions")} className="flex flex-col gap-4">
        {qs.map((q, i) => (
          <div key={q.id} className="flex flex-col gap-2 print:break-inside-avoid">
            {flags[i] && q.unitId && <h2 className="mt-2 border-b border-border pb-1 text-base font-bold">{unitTitle(sheet.units, q.unitId)}</h2>}
            <div className="flex gap-2">
              <span className="shrink-0 font-bold">{i + 1}.</span>
              <Markdown text={q.prompt} format={q.format} className="min-w-0 flex-1 break-words leading-relaxed" />
            </div>
            <ul className="flex flex-col gap-1 pl-6">
              {q.choices.map((c) => (
                <li key={c.ord} className="flex gap-2">
                  <span className="shrink-0">{circled(c.ord)}</span>
                  <Markdown text={c.text} format={q.format} inline className="min-w-0 flex-1 break-words" />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {mode === "answers" && qs.length > 0 && (
        <section data-testid="worksheet-answers" className="flex flex-col gap-3 break-before-page">
          <h2 className="text-lg font-bold">{t("worksheet.answers_heading")}</h2>
          <ul className="columns-3 gap-4 text-sm sm:columns-5 print:columns-6">
            {answerCells(qs.map(answerOrds)).map((cell) => (
              <li key={cell} className="break-inside-avoid tabular-nums">
                {cell}
              </li>
            ))}
          </ul>
        </section>
      )}

      {mode === "explanations" && qs.length > 0 && (
        <section data-testid="worksheet-answers" className="flex flex-col gap-4 break-before-page">
          <h2 className="text-lg font-bold">{t("worksheet.explanations_heading")}</h2>
          {qs.map((q, i) => {
            const perChoice = q.choices.filter((c) => c.explanation);
            const answer = circledList(answerOrds(q));
            return (
              <div key={q.id} className="flex flex-col gap-1 print:break-inside-avoid">
                <p className="font-semibold">
                  {i + 1}. {answer === "" ? t("worksheet.no_answer") : `${t("worksheet.answer")} ${answer}`}
                </p>
                <Markdown text={q.explanation} format={q.format} className="min-w-0 break-words text-sm leading-relaxed" />
                {perChoice.length > 0 && (
                  <ul className="flex flex-col gap-1 pl-4 text-sm text-muted" aria-label={t("worksheet.choice_explanations")}>
                    {perChoice.map((c) => (
                      <li key={c.ord} className="flex gap-2">
                        <span className="shrink-0">{circled(c.ord)}</span>
                        <Markdown text={c.explanation} format={q.format} inline className="min-w-0 flex-1 break-words" />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
