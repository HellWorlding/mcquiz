"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import { unansweredNumbers } from "../../domain/mock-exam";
import type { ExamPaperView } from "../../application/exam";
import { saveExamAnswerAction, submitExamAction } from "../actions";
import { ExamQuestionCard } from "./ExamQuestionCard";
import { OmrPanel, type OmrRow } from "./OmrPanel";

type Answer = { selectedOrd: number | null; confused: boolean };
const EMPTY: Answer = { selectedOrd: null, confused: false };
const RETRY_MS = 1500;
type SaveFail = "retry" | "final";

/** 초 → m:ss (60분 넘으면 분이 그대로 커진다: 180:00) */
function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * 서버 시차를 마운트 때 한 번 보정한 카운트다운. 마운트 전에는 null(하이드레이션 불일치 방지).
 * 0 에 닿으면 onTimeout 을 한 번 부른다.
 */
export function useExamCountdown(startedAt: string, durationSec: number, serverNow: string, onTimeout: () => void): number | null {
  const [left, setLeft] = useState<number | null>(null);
  const fired = useRef(false);
  const timeoutRef = useRef(onTimeout);
  useEffect(() => {
    timeoutRef.current = onTimeout;
  }, [onTimeout]);
  useEffect(() => {
    const skew = Date.now() - Date.parse(serverNow); // 클라이언트 − 서버
    const deadline = Date.parse(startedAt) + durationSec * 1000 + skew; // 클라이언트 시계 기준 마감
    const tick = () => {
      const sec = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setLeft(Number.isFinite(sec) ? sec : 0);
      if (sec <= 0 && !fired.current) {
        fired.current = true;
        timeoutRef.current();
      }
    };
    tick();
    const h = window.setInterval(tick, 1000);
    return () => window.clearInterval(h);
  }, [startedAt, durationSec, serverNow]);
  return left;
}

/**
 * 모의고사 응시 화면. 답안 상태는 이 컴포넌트의 Map 하나 — 문항 카드와 OMR 이 둘 다 여기서 그린다(ME8).
 * 고르면 즉시 저장(ME7), 실패하면 한 번 다시 시도하고 그래도 실패면 그 문항에 표시를 남긴다.
 * T8 확장 지점: requestSubmit(제출 확인 모달), handleTimeout(시간 0), goTo/choose/toggleConfused(단축키·모바일 시트).
 */
export function ExamRunner({ paper }: { paper: ExamPaperView }) {
  const t = useT();
  const router = useRouter();
  const { sitting, questions } = paper;
  const total = questions.length;
  const resultHref = `/exam/${sitting.id}/result`;

  const [answers, setAnswers] = useState<Map<string, Answer>>(
    () => new Map(paper.answers.map((a) => [a.questionId, { selectedOrd: a.selectedOrd, confused: a.confused }])),
  );
  const answersRef = useRef(answers);
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState<Map<string, SaveFail>>(() => new Map());
  const [pending, setPending] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [expired, setExpired] = useState(false);
  const submittedRef = useRef(false);

  const ids = sitting.questionIds;
  const answerOf = (qid: string): Answer => answers.get(qid) ?? EMPTY;

  const markFailed = (qid: string, state: SaveFail | null) =>
    setFailed((prev) => {
      if ((prev.get(qid) ?? null) === state) return prev;
      const next = new Map(prev);
      if (state) next.set(qid, state);
      else next.delete(qid);
      return next;
    });

  /** 서버 저장. 실패하면 RETRY_MS 뒤 그 문항의 최신 값으로 한 번 더, 그래도 실패면 표시를 남긴다 */
  const persist = async (qid: string) => {
    setPending((n) => n + 1);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await new Promise((res) => window.setTimeout(res, RETRY_MS));
      const a = answersRef.current.get(qid) ?? EMPTY;
      const r = await saveExamAnswerAction({ sittingId: sitting.id, questionId: qid, selectedOrd: a.selectedOrd, confused: a.confused }).catch(() => null);
      if (r?.ok) {
        markFailed(qid, null);
        break;
      }
      markFailed(qid, attempt === 0 ? "retry" : "final");
    }
    setPending((n) => n - 1);
  };

  const update = (qid: string, patch: Partial<Answer>) => {
    const next = new Map(answersRef.current);
    next.set(qid, { ...(next.get(qid) ?? EMPTY), ...patch });
    answersRef.current = next;
    setAnswers(next);
    void persist(qid);
  };

  /** ord 선택. 이미 고른 것을 다시 누르면 해제(null 저장) */
  const choose = (qid: string, ord: number) => {
    if (submittedRef.current) return;
    update(qid, { selectedOrd: answerOf(qid).selectedOrd === ord ? null : ord });
  };
  const toggleConfused = (qid: string) => {
    if (submittedRef.current) return;
    update(qid, { confused: !answerOf(qid).confused });
  };
  const goTo = (i: number) => setIdx(Math.min(Math.max(0, i), total - 1));

  const submit = useCallback(async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    // 결과가 무엇이든(이미 제출·시간 초과 확정 포함) 결과 화면에서 상태를 다시 읽는다
    await submitExamAction({ sittingId: sitting.id }).catch(() => null);
    router.replace(resultHref);
  }, [sitting.id, router, resultHref]);

  /** T8: 여기에 확인 모달을 끼운다 */
  const requestSubmit = () => void submit();
  /** 시간 0 — 모달 없이 즉시 제출 */
  const handleTimeout = useCallback(() => {
    setExpired(true);
    void submit();
  }, [submit]);

  const left = useExamCountdown(sitting.startedAt, sitting.durationSec, paper.serverNow, handleTimeout);

  const answerList = useMemo(() => [...answers].map(([questionId, a]) => ({ questionId, ...a })), [answers]);
  const unanswered = useMemo(() => unansweredNumbers(ids, answerList), [ids, answerList]);

  /** 화면 번호(선지 위치 1..) ↔ 저장 값(선지 ord). 문항이 빠졌으면 위치 = ord */
  const posOf = (i: number, ord: number | null): number | null => {
    if (ord === null) return null;
    const q = questions[i]?.question;
    if (!q) return ord;
    const p = q.choices.findIndex((c) => c.ord === ord);
    return p < 0 ? null : p + 1;
  };
  const ordAt = (i: number, pos: number): number | null => {
    const q = questions[i]?.question;
    if (!q) return null;
    return q.choices[pos - 1]?.ord ?? null;
  };

  const rows: OmrRow[] = questions.map((item, i) => {
    const qid = ids[i];
    const a = answerOf(qid);
    return { number: item.number, selectedPos: posOf(i, a.selectedOrd), confused: a.confused, saveFailed: failed.has(qid) };
  });

  const pickFromOmr = (i: number, pos: number) => {
    goTo(i);
    const ord = ordAt(i, pos);
    if (ord !== null) choose(ids[i], ord);
  };

  const cur = questions[idx];
  const curId = ids[idx];
  const curAnswer = answerOf(curId);
  const warnCls = left === null ? "" : left <= 60 ? "bg-bad-soft text-bad" : left <= 300 ? "bg-warn-soft text-warn" : "";

  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start">
      <section className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-center justify-between gap-2 text-sm">
          <h1 className="min-w-0 truncate font-semibold">{sitting.title}</h1>
          <span className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 font-mono text-xs tabular-nums ${warnCls}`} aria-live="off">
            {left === null ? " " : t("exam.run.remaining", { left: clock(left), total: clock(sitting.durationSec) })}
          </span>
        </div>
        <div className="flex items-center justify-between gap-1 text-sm text-muted">
          <button type="button" className="btn-ghost btn-sm px-3 disabled:opacity-30" disabled={idx === 0} aria-label={t("common.prev")} title={t("common.prev")} onClick={() => goTo(idx - 1)}>
            ‹
          </button>
          <span className="whitespace-nowrap tabular-nums">
            {t("exam.run.position", { n: idx + 1, total })}
            {pending > 0 && <span className="ml-2 text-xs">{t("exam.run.saving")}</span>}
          </span>
          <button type="button" className="btn-ghost btn-sm px-3 disabled:opacity-30" disabled={idx + 1 >= total} aria-label={t("common.next")} title={t("common.next")} onClick={() => goTo(idx + 1)}>
            ›
          </button>
        </div>
        {expired && <div className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">{t("exam.run.expired")}</div>}
        {cur && (
          <ExamQuestionCard
            key={curId}
            number={cur.number}
            question={cur.question}
            selectedOrd={curAnswer.selectedOrd}
            confused={curAnswer.confused}
            saveFailed={failed.get(curId) ?? null}
            onSelect={(ord) => choose(curId, ord)}
            onToggleConfused={() => toggleConfused(curId)}
          />
        )}
        <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-2 border-t border-border bg-background px-4 py-3 md:mx-0 md:rounded-xl md:border">
          <span className="min-w-0 text-sm text-muted tabular-nums">{t("exam.run.unanswered", { k: unanswered.length, total })}</span>
          <button type="button" className="btn-primary btn-sm shrink-0 whitespace-nowrap" disabled={submitting} onClick={requestSubmit}>
            {t("exam.run.submit")}
          </button>
        </div>
      </section>
      <aside className="sticky top-20 hidden w-56 shrink-0 md:block">
        <OmrPanel rows={rows} currentIndex={idx} answeredCount={total - unanswered.length} onPick={pickFromOmr} onJump={goTo} />
      </aside>
    </div>
  );
}
