"use client";
import Link from "next/link";
import { useState } from "react";
import { ChatDock, EvidencePanel, type ChatDockQuestion } from "@/contexts/knowledge/ui";
import { useT } from "@/shared/i18n/client";
import { cleanExplanation, unitPathLabel } from "@/shared/labels";
import { Markdown, formatOf } from "@/shared/ui/Markdown";
import { QuestionBadges, SourceQuote } from "@/shared/ui/QuestionMeta";
import type { ExamResultItem, ExamResultView } from "../../application/exam";
import { gradeQuizAnswer } from "../../domain/runner";
import { CIRCLED } from "./ExamQuestionCard";
import { ReportButton } from "./ReportModal";

/** 단원 경로 라벨용 평면 목록 */
export type ExamResultUnit = { id: string; parent_id: string | null; no: number | null; title: string };

/** listHref: 그 과목의 모의고사 화면 (키워드 주소, page 가 만든다) */
type Props = { view: ExamResultView; units: ExamResultUnit[]; listHref: string };
type ResultQuestion = ExamResultItem["question"];

/** AI 채팅에 넘기는 문항 모양 (Knowledge 의 ChatDockQuestion). 정답 표시는 선지의 is_correct (복수 정답) */
const toChatQuestion = (q: ResultQuestion): ChatDockQuestion => ({ id: q.id, prompt: q.prompt, explanation: q.explanation, correctChoice: q.correct_choice, choices: q.choices.map((c) => ({ ord: c.ord, text: c.text, isCorrect: c.is_correct })), format: formatOf(q) });

/** 이 선지가 (지금) 정답인가: 선지의 is_correct. 옛 모양(is_correct 없음)이면 correct_choice */
const isAnswerChoice = (q: ResultQuestion, c: ResultQuestion["choices"][number]): boolean => c.is_correct ?? c.ord === q.correct_choice;

function mmss(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** 모의고사 결과: 점수 머리 → 다시 볼 문항(틀림·안 푼·헷갈림·저장함) → 맞은 문항. 둘 다 해설까지 (D-031 Q7·Q11) */
export function ExamResult({ view, units, listHref }: Props) {
  const t = useT();
  const { sitting, score, summary, review, rest, missingNumbers, submitReason, elapsedSec } = view;
  const [wrongOnly, setWrongOnly] = useState(false);
  // 우하단 AI 채팅 모달. 문항의 "AI에게 질문하기" 로 그 문항(chatTarget)을 깔고 연다.
  // 이 화면은 제출된 응시만 그린다(로더). 같은 문항이 다른 진행 중 응시에 들어 있으면 서버가 정답을 뺀다
  const [chatOpen, setChatOpen] = useState(false);
  const [chatTarget, setChatTarget] = useState<ResultQuestion | null>(null);
  const askAbout = (q: ResultQuestion) => {
    setChatTarget(q);
    setChatOpen(true);
  };
  const wrongItems = review.filter((it) => it.status !== "correct");
  const shown = wrongOnly ? wrongItems : review;
  const setId = typeof sitting.paperRef.setId === "string" ? sitting.paperRef.setId : null;
  const chip = (on: boolean, cls: string) => `rounded-full border px-3 py-1 text-sm disabled:opacity-40 ${on ? cls : "border-border"}`;

  return (
    <section className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4">
      <div className="card flex flex-col gap-2">
        <p className="text-sm text-muted">{t("exam.result.title")}</p>
        <h1 className="break-words text-xl font-bold">{sitting.title}</h1>
        <p className="text-3xl font-bold tabular-nums text-accent">
          {score.kind === "points"
            ? t("exam.result.score_pts", { earned: score.earned, max: score.max })
            : t("exam.result.score_count", { correct: score.correct, total: score.total, pct: score.percent })}
        </p>
        <p className="tabular-nums">{t("exam.result.summary", { correct: summary.correct, wrong: summary.wrong, unanswered: summary.unanswered })}</p>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-mono tabular-nums">{t("exam.result.time_used", { time: mmss(elapsedSec), total: mmss(sitting.durationSec) })}</span>
          {submitReason === "timeout" && <span className="badge bg-warn-soft text-warn">{t("exam.result.timeout")}</span>}
        </p>
        {missingNumbers.length > 0 && <p className="text-sm text-muted">{t("exam.result.missing", { list: missingNumbers.join(", ") })}</p>}
      </div>

      {review.length > 0 && (
        <div className="card min-w-0">
          <h2 className="font-bold">
            {t("exam.result.review")} <span className="tabular-nums">({review.length})</span>
          </h2>
          <p className="text-sm text-muted">{t("exam.result.review_help")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" aria-pressed={!wrongOnly} onClick={() => setWrongOnly(false)} className={chip(!wrongOnly, "border-accent bg-accent-soft text-accent")}>
              {t("quiz.review_all")} {review.length}
            </button>
            <button
              type="button"
              aria-pressed={wrongOnly}
              disabled={wrongItems.length === 0}
              onClick={() => setWrongOnly(true)}
              className={chip(wrongOnly, "border-bad bg-bad-soft text-bad")}
            >
              {t("exam.result.wrong_only")} {wrongItems.length}
            </button>
          </div>
          <ItemList items={shown} units={units} subjectId={sitting.subjectId} onAsk={askAbout} />
        </div>
      )}

      {rest.length > 0 && (
        <div className="card min-w-0">
          <h2 className="font-bold">
            {t("exam.result.rest")} <span className="tabular-nums">({rest.length})</span>
          </h2>
          <ItemList items={rest} units={units} subjectId={sitting.subjectId} onAsk={askAbout} />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {setId && (
          <Link href={`/exam/start?set=${encodeURIComponent(setId)}`} className="btn-primary">
            {t("exam.result.retake")}
          </Link>
        )}
        <Link href={listHref} className="btn-secondary">
          {t("exam.result.back")}
        </Link>
      </div>
      {chatTarget && (
        <ChatDock key={chatTarget.id} subjectId={sitting.subjectId} subjectName={sitting.title} question={toChatQuestion(chatTarget)} revealed open={chatOpen} onOpenChange={setChatOpen} />
      )}
    </section>
  );
}

function ItemList({ items, units, subjectId, onAsk }: { items: ExamResultItem[]; units: ExamResultUnit[]; subjectId: string; onAsk: (q: ResultQuestion) => void }) {
  return (
    <ol className="mt-3 flex flex-col gap-4">
      {items.map((it) => (
        <ResultItem key={it.question.id} item={it} units={units} subjectId={subjectId} onAsk={onAsk} />
      ))}
    </ol>
  );
}

function ResultItem({ item, units, subjectId, onAsk }: { item: ExamResultItem; units: ExamResultUnit[]; subjectId: string; onAsk: (q: ResultQuestion) => void }) {
  const t = useT();
  const { number, question: q, answer, status } = item;
  const fmt = formatOf(q);
  const unit = q.unit_id ? unitPathLabel(units, q.unit_id) : null;
  // 채점은 제출 당시 정답(isCorrect), 표시는 현재 정답 — 둘이 어긋나면 알린다
  const answerChanged = answer.selectedOrds.length > 0 && answer.isCorrect !== (gradeQuizAnswer(q.choices, answer.selectedOrds) === true);
  return (
    <li className="min-w-0 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <p className="flex flex-wrap items-center gap-1 text-xs">
        {status === "correct" && <span className="badge bg-ok-soft text-ok">{t("exam.result.status_correct")}</span>}
        {status === "wrong" && <span className="badge bg-bad-soft text-bad">{t("common.wrong")}</span>}
        {status === "unanswered" && <span className="badge bg-bad-soft text-bad">{t("exam.result.unanswered")}</span>}
        {answer.confused && <span className="badge bg-warn-soft text-warn">{t("quiz.confused_on")}</span>}
        {!q.choices.some((c) => isAnswerChoice(q, c)) && <span className="badge bg-background text-muted">{t("exam.result.no_answer_set")}</span>}
        {unit && <span className="min-w-0 break-words text-muted">{unit}</span>}
      </p>
      <div className="mt-1 flex gap-1 font-semibold">
        <span className="shrink-0 tabular-nums">{number}.</span>
        <Markdown text={q.prompt} format={fmt} className="min-w-0 flex-1 break-words" />
      </div>
      <ul className="mt-2 flex flex-col gap-1.5">
        {q.choices.map((c, i) => {
          // 고른 정답·놓친 정답 모두 초록, 고른 오답 빨강 (캡틴 확정 12-25)
          const isAnswer = isAnswerChoice(q, c);
          const isMine = answer.selectedOrds.includes(c.ord);
          const tone = isAnswer ? "border-ok bg-ok-soft" : isMine ? "border-bad bg-bad-soft" : "border-border";
          return (
            <li key={c.ord} className={`min-w-0 rounded-xl border px-3 py-2 ${tone}`}>
              <div className="flex min-w-0 items-start gap-2">
                <span className={`shrink-0 font-bold ${isAnswer ? "text-ok" : isMine ? "text-bad" : "text-muted"}`}>{CIRCLED[i] ?? i + 1}</span>
                <span className="min-w-0 flex-1 break-words">
                  <Markdown text={c.text} format={fmt} inline />
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 text-xs">
                  {isAnswer && <span className="badge border border-ok bg-card text-ok">{t("common.answer")}</span>}
                  {isMine && <span className={`badge border bg-card ${isAnswer ? "border-ok text-ok" : "border-bad text-bad"}`}>{t("exam.result.my_answer")}</span>}
                </span>
              </div>
              {c.explanation && <Markdown text={cleanExplanation(c.explanation)} format={fmt} className="mt-1 text-sm text-muted" />}
            </li>
          );
        })}
      </ul>
      {answerChanged && <p className="mt-2 text-sm text-muted">{t("exam.result.answer_changed")}</p>}
      {q.explanation && <Markdown text={q.explanation} format={fmt} className="mt-2 text-sm text-muted" />}
      <SourceQuote q={q} className="mt-1" />
      <div className="mt-1">
        <QuestionBadges q={q} />
      </div>
      <div className="mt-2 flex flex-wrap items-start gap-2">
        <EvidencePanel questionId={q.id} subjectId={subjectId} />
        <button type="button" className="btn-ghost btn-sm" onClick={() => onAsk(q)}>
          {t("chat.fab")}
        </button>
        <ReportButton questionId={q.id} />
      </div>
    </li>
  );
}
