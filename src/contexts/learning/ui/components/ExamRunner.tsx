"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import { unansweredNumbers } from "../../domain/mock-exam";
import { EXAM_ALREADY_SUBMITTED, type ExamPaperView } from "../../application/exam";
import { saveExamAnswerAction, submitExamAction } from "../actions";
import { ExamQuestionCard } from "./ExamQuestionCard";
import { OmrPanel, omrBubbleCount, type OmrRow } from "./OmrPanel";
import { ExamSubmitModal } from "./ExamSubmitModal";
import { ExamOmrSheet } from "./ExamOmrSheet";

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
    // 탭이 백그라운드에서 돌아오면 바로 한 번 (타이머가 늦춰졌을 수 있다)
    const onVis = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(h);
      document.removeEventListener("visibilitychange", onVis);
    };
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
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const submittedRef = useRef(false);
  /** 저장 실패(재시도 대기·최종) 문항 id — 복구 때 최신 값으로 다시 보낸다 */
  const failedIds = useRef(new Set<string>());
  const retryTimers = useRef(new Map<string, number>());
  const inflight = useRef(new Set<Promise<boolean>>());

  const ids = sitting.questionIds;
  const answerOf = (qid: string): Answer => answersRef.current.get(qid) ?? EMPTY;

  const markFailed = (qid: string, state: SaveFail | null) => {
    if (state) failedIds.current.add(qid);
    else failedIds.current.delete(qid);
    setFailed((prev) => {
      if ((prev.get(qid) ?? null) === state) return prev;
      const next = new Map(prev);
      if (state) next.set(qid, state);
      else next.delete(qid);
      return next;
    });
  };

  /** 그 문항의 최신 값을 한 번 보낸다. 성공·실패 표시까지 */
  const saveOnce = (qid: string, failState: SaveFail): Promise<boolean> => {
    const a = answersRef.current.get(qid) ?? EMPTY;
    setPending((n) => n + 1);
    const p = saveExamAnswerAction({ sittingId: sitting.id, questionId: qid, selectedOrd: a.selectedOrd, confused: a.confused })
      .then((r) => r.ok)
      .catch(() => false)
      .then((ok) => {
        setPending((n) => n - 1);
        inflight.current.delete(p);
        markFailed(qid, ok ? null : failState);
        return ok;
      });
    inflight.current.add(p);
    return p;
  };

  /** 실패했던 문항을 모두 최신 값으로 다시 보낸다(대기 중인 재시도도 즉시). 진행 중 저장을 먼저 기다린다. 전부 성공이면 true */
  const flush = async (): Promise<boolean> => {
    await Promise.all([...inflight.current]);
    for (const h of retryTimers.current.values()) window.clearTimeout(h);
    retryTimers.current.clear();
    const results = await Promise.all([...failedIds.current].map((qid) => saveOnce(qid, "final")));
    return results.every(Boolean);
  };
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });

  /** 저장. 실패하면 RETRY_MS 뒤 한 번 더(그래도 실패면 final), 성공하면 밀린 실패분도 다시 보낸다 */
  const persist = async (qid: string) => {
    const prev = retryTimers.current.get(qid);
    if (prev !== undefined) window.clearTimeout(prev);
    retryTimers.current.delete(qid);
    if (await saveOnce(qid, "retry")) {
      if (failedIds.current.size > 0) void flush();
      return;
    }
    retryTimers.current.set(
      qid,
      window.setTimeout(() => {
        retryTimers.current.delete(qid);
        void saveOnce(qid, "final");
      }, RETRY_MS),
    );
  };

  // 네트워크가 돌아오면 실패분 재저장
  useEffect(() => {
    const onOnline = () => void flushRef.current();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  const update = (qid: string, patch: Partial<Answer>) => {
    const next = new Map(answersRef.current);
    next.set(qid, { ...(next.get(qid) ?? EMPTY), ...patch });
    answersRef.current = next;
    setAnswers(next);
    void persist(qid);
  };

  /** ord 선택(라디오처럼: 같은 선지를 다시 눌러도 유지). 해제는 clearChoice */
  const choose = (qid: string, ord: number) => {
    if (submittedRef.current || answerOf(qid).selectedOrd === ord) return;
    update(qid, { selectedOrd: ord });
  };
  const clearChoice = (qid: string) => {
    if (submittedRef.current || answerOf(qid).selectedOrd === null) return;
    update(qid, { selectedOrd: null });
  };
  const toggleConfused = (qid: string) => {
    if (submittedRef.current) return;
    update(qid, { confused: !answerOf(qid).confused });
  };
  const goTo = (i: number) => setIdx(Math.min(Math.max(0, i), total - 1));

  /** 제출. 먼저 실패분을 다시 저장하고, 실패하면 멈춘다(auto=시간 0 은 그대로 제출 — 서버가 저장된 값으로 채점) */
  const submit = useCallback(
    async (auto: boolean) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setSubmitting(true);
      setSubmitError(null);
      const reset = (msg: string) => {
        submittedRef.current = false;
        setSubmitting(false);
        setSubmitError(msg);
      };
      const saved = await flushRef.current();
      if (!saved && !auto) return reset(t("exam.run.save_failed_final"));
      const r = await submitExamAction({ sittingId: sitting.id }).catch(() => null);
      if (r && (r.ok || r.error === EXAM_ALREADY_SUBMITTED)) router.replace(resultHref);
      else reset(r && !r.ok ? r.error : t("quiz.sync_error"));
    },
    [sitting.id, router, resultHref, t],
  );

  /** [답안 제출] → 확인 모달(안 푼 번호 목록). 실제 제출은 모달의 확인 */
  const requestSubmit = () => {
    setSheetOpen(false);
    setSubmitError(null);
    setConfirmOpen(true);
  };
  /** 시간 0 — 모달 없이 즉시 제출(열려 있던 모달·시트는 닫는다) */
  const handleTimeout = useCallback(() => {
    setConfirmOpen(false);
    setSheetOpen(false);
    setExpired(true);
    void submit(true);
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
    const a = answers.get(qid) ?? EMPTY;
    return { number: item.number, selectedPos: posOf(i, a.selectedOrd), choiceCount: item.question?.choices.length ?? 0, confused: a.confused, saveFailed: failed.has(qid) };
  });
  const bubbles = omrBubbleCount(questions.map((q) => q.question?.choices.length ?? 0));

  const pickFromOmr = (i: number, pos: number) => {
    goTo(i);
    const ord = ordAt(i, pos);
    if (ord !== null) choose(ids[i], ord);
  };

  const cur = questions[idx];
  const curId = ids[idx];
  const curAnswer = answers.get(curId) ?? EMPTY;
  const answeredCount = total - unanswered.length;

  // 응시 화면에서만 당겨서 새로고침·바운스를 끈다(D-026 과 같은 html 클래스)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("quiz-solving");
    return () => root.classList.remove("quiz-solving");
  }, []);

  /** 단축키: 1~5 선지, ←/→ 이동, Q 헷갈림. Enter 는 쓰지 않는다(오제출 방지). 입력 중·모달/시트 열림 중엔 무시 */
  useEffect(() => {
    if (confirmOpen || sheetOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        goTo(idx + (e.key === "ArrowRight" ? 1 : -1));
        return;
      }
      // 글자 키는 물리 키로 본다(한글 입력 상태 포함)
      if (e.code === "KeyQ") {
        e.preventDefault();
        toggleConfused(curId);
        return;
      }
      if (/^[1-5]$/.test(e.key)) {
        const c = cur?.question?.choices[Number(e.key) - 1];
        if (!c) return;
        e.preventDefault();
        choose(curId, c.ord);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const warnCls = left === null ? "" : left <= 60 ? "bg-bad-soft text-bad" : left <= 300 ? "bg-warn-soft text-warn" : "";

  return (
    <div className="flex flex-col gap-3 overscroll-y-contain md:flex-row md:items-start">
      <section className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-center justify-between gap-2 text-sm">
          <h1 className="min-w-0 truncate font-semibold">{sitting.title}</h1>
          <span className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 font-mono text-xs tabular-nums ${warnCls}`} aria-live="off">
            {left === null ? " " : t("exam.run.remaining", { left: clock(left), total: clock(sitting.durationSec) })}
          </span>
        </div>
        <div className="flex items-center justify-between gap-1 text-sm text-muted">
          <button type="button" className="btn-ghost btn-sm px-3 aria-disabled:opacity-30" aria-disabled={idx === 0} aria-label={t("common.prev")} title={t("common.prev")} onClick={() => idx > 0 && goTo(idx - 1)}>
            ‹
          </button>
          <span className="whitespace-nowrap tabular-nums" aria-live="polite">
            {t("exam.run.position", { n: idx + 1, total })}
            {pending > 0 && <span className="ml-2 text-xs">{t("exam.run.saving")}</span>}
          </span>
          <button type="button" className="btn-ghost btn-sm px-3 aria-disabled:opacity-30" aria-disabled={idx + 1 >= total} aria-label={t("common.next")} title={t("common.next")} onClick={() => idx + 1 < total && goTo(idx + 1)}>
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
            onClear={() => clearChoice(curId)}
            onToggleConfused={() => toggleConfused(curId)}
          />
        )}
        <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-2 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:mx-0 md:rounded-xl md:border">
          {submitError && (
            <span role="alert" className="min-w-0 flex-1 text-sm text-bad">
              {submitError}
            </span>
          )}
          <span className="hidden min-w-0 text-sm text-muted tabular-nums md:inline">{t("exam.run.unanswered", { k: unanswered.length, total })}</span>
          <button type="button" className="btn-secondary btn-sm shrink-0 whitespace-nowrap tabular-nums md:hidden" aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={() => setSheetOpen(true)}>
            {t("exam.run.sheet_progress", { done: answeredCount, total })}
          </button>
          <button type="button" className="btn-primary btn-sm shrink-0 whitespace-nowrap" disabled={submitting} onClick={requestSubmit}>
            {t("exam.run.submit")}
          </button>
        </div>
        <p className="hidden text-xs text-muted md:block">{t("exam.run.shortcuts")}</p>
      </section>
      <aside className="sticky top-20 hidden w-56 shrink-0 md:block">
        <OmrPanel rows={rows} bubbles={bubbles} currentIndex={idx} answeredCount={answeredCount} onPick={pickFromOmr} onJump={goTo} />
      </aside>
      <ExamOmrSheet open={sheetOpen} onClose={() => setSheetOpen(false)} rows={rows} bubbles={bubbles} currentIndex={idx} answeredCount={answeredCount} onPick={pickFromOmr} onJump={goTo} />
      <ExamSubmitModal
        open={confirmOpen}
        unanswered={unanswered}
        submitting={submitting}
        error={submitError}
        onConfirm={() => void submit(false)}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
