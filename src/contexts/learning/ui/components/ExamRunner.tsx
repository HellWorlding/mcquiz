"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import { unansweredNumbers } from "../../domain/mock-exam";
import { EXAM_ALREADY_SUBMITTED, type ExamPaperView } from "../../application/exam";
import { saveExamAnswerAction, submitExamAction } from "../actions";
import { ExamQuestionCard } from "./ExamQuestionCard";
import { OmrPanel, omrBubbleCount, type OmrRow } from "./OmrPanel";
import { ExamSubmitModal } from "./ExamSubmitModal";
import { ExamOmrSheet } from "./ExamOmrSheet";
import { ExamTakenSheet } from "./ExamTakenSheet";
import { toggleExamPick } from "../exam-pick";
import { PendingAnnouncer, PendingLabel, SlowToast, usePendingDelay, useSlowRequests } from "./PendingFeedback";

type Answer = { selectedOrds: readonly number[]; confused: boolean };
const EMPTY: Answer = { selectedOrds: [], confused: false };
const ordsOf = (a: Answer): number[] => [...a.selectedOrds];
const RETRY_MS = 1500;
/** 클라이언트 마감을 서버 마감보다 앞당기는 안전 여유 */
const SAFETY_MS = 1000;
type SaveFail = "retry" | "final";

/** 초 → m:ss (60분 넘으면 분이 그대로 커진다: 180:00) */
function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * 서버 시차를 마운트 때 한 번 보정한 카운트다운. 마운트 전에는 null(하이드레이션 불일치 방지).
 * 0 에 닿으면 onTimeout 을 한 번 부른다. stopped 면 멈춘다(마지막 값 그대로, 자동 제출 없음 — 이미 제출 시트).
 */
export function useExamCountdown(startedAt: string, durationSec: number, serverNow: string, onTimeout: () => void, stopped = false): number | null {
  const [left, setLeft] = useState<number | null>(null);
  const fired = useRef(false);
  const timeoutRef = useRef(onTimeout);
  useEffect(() => {
    timeoutRef.current = onTimeout;
  }, [onTimeout]);
  useEffect(() => {
    if (stopped) return;
    const skew = Date.now() - Date.parse(serverNow); // 클라이언트 − 서버
    // 클라이언트 시계 기준 마감. skew 에는 서버 렌더~마운트 지연도 섞여 마감이 늦어지므로 1초 안전 여유로 보정한다
    // (서버 유예 5초 — 표시·자동 제출이 서버 마감보다 늦지 않게)
    const deadline = Date.parse(startedAt) + durationSec * 1000 + skew - SAFETY_MS;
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
  }, [startedAt, durationSec, serverNow, stopped]);
  return left;
}

/**
 * 모의고사 응시 화면. 답안 상태는 이 컴포넌트의 Map 하나 — 문항 카드와 OMR 이 둘 다 여기서 그린다(ME8).
 * 고르면 즉시 저장(ME7), 실패하면 한 번 다시 시도하고 그래도 실패면 그 문항에 표시를 남긴다.
 * T8 확장 지점: requestSubmit(제출 확인 모달), handleTimeout(시간 0), goTo/choose/toggleConfused(단축키·모바일 시트).
 */
/** listHref: 과목의 모의고사 목록 (키워드 주소 — 서버 화면이 만들어 넘긴다) */
export function ExamRunner({ paper, listHref }: { paper: ExamPaperView; listHref: string }) {
  const t = useT();
  const router = useRouter();
  const { sitting, questions } = paper;
  const total = questions.length;
  const resultHref = `/exam/${sitting.id}/result`;

  const [answers, setAnswers] = useState<Map<string, Answer>>(() => new Map(paper.answers.map((a) => [a.questionId, { selectedOrds: a.selectedOrds, confused: a.confused }])));
  /** 정답 수만큼 고른 뒤 다른 선지를 누른 문항 — 그 문항 카드에 안내를 띄운다(고르기·해제하면 지운다) */
  const [fullId, setFullId] = useState<string | null>(null);
  const answersRef = useRef(answers);
  const [idx, setIdx] = useState(0);
  const [failed, setFailed] = useState<Map<string, SaveFail>>(() => new Map());
  const [pending, setPending] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  /** 제출 버튼은 1초 넘으면 "처리 중…", 답 저장·제출 요청 하나가 10초 넘게 안 끝나면 아래 "응답이 늦어요" (2026-12-29 시안) */
  const submitPhase = usePendingDelay(submitting);
  const { slow, track } = useSlowRequests();
  /** 제출이 끝나 결과 화면으로 가는 중 — 이동은 늦음으로 세지 않는다(제출 잠금 submittedRef 와 따로) */
  const [navigating, setNavigating] = useState(false);
  const [expired, setExpired] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  /** 다른 탭·기기가 먼저 제출했다(409) — 이미 제출 시트를 띄우고 더 고치지 않는다 */
  const [taken, setTaken] = useState(false);
  const takenRef = useRef(false);
  /** 이 탭이 제출 요청을 한 번이라도 보냈다 — 응답을 못 받고 다시 보낸 제출이 "이미 제출" 이면 내 제출이다 */
  const submitSentRef = useRef(false);
  const submittedRef = useRef(false);
  /** 마감 지남(이후 답 바꾸기·단축키 무시, 제출은 모달 없이 자동 제출) */
  const expiredRef = useRef(false);
  /** 수동 제출 진행 중에 마감이 왔다 — 수동이 실패하면 바로 자동 제출로 다시 */
  const autoPendingRef = useRef(false);
  /** 저장 실패(재시도 대기·최종) 문항 id — 복구 때 최신 값으로 다시 보낸다 */
  const failedIds = useRef(new Set<string>());
  const retryTimers = useRef(new Map<string, number>());
  const inflight = useRef(new Set<Promise<boolean>>());

  const ids = sitting.questionIds;
  const answerOf = (qid: string): Answer => answersRef.current.get(qid) ?? EMPTY;

  /**
   * 이미 제출된 응시: 잠그고(답·제출·단축키 무시) 재시도·밀린 저장을 모두 버리고 열린 모달·시트를 닫는다.
   * 이 탭의 마감이 지났으면(시간 초과 확정) 시트 없이 결과 화면으로, 아니면 이미 제출 시트.
   * 저장 오류에는 제출 사유가 없어 DB 를 다시 읽지 않고 이 탭의 마감으로 가른다
   */
  const showTaken = useCallback(() => {
    takenRef.current = true;
    submittedRef.current = true;
    for (const h of retryTimers.current.values()) window.clearTimeout(h);
    retryTimers.current.clear();
    failedIds.current.clear();
    setConfirmOpen(false);
    setSheetOpen(false);
    if (expiredRef.current) return router.replace(resultHref);
    setSubmitting(false);
    setTaken(true);
  }, [router, resultHref]);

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
    const p = track(saveExamAnswerAction({ sittingId: sitting.id, questionId: qid, selectedOrds: ordsOf(a), confused: a.confused }))
      .then((r) => {
        // 다른 탭·기기가 먼저 제출했다. 내 제출이 진행 중이면 그 흐름(submit)이 takenRef 를 보고 시트를 띄운다
        if (!r.ok && r.error === EXAM_ALREADY_SUBMITTED) {
          takenRef.current = true;
          if (!submittedRef.current) showTaken();
        }
        return r.ok;
      })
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
    if (takenRef.current) return false; // 이미 제출 — 다시 보내지 않는다(온라인 복구 포함)
    await Promise.all([...inflight.current]);
    if (takenRef.current) return false;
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
    if (takenRef.current) return; // 이미 제출로 거절됐다 — 재시도를 다시 걸지 않는다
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

  const locked = () => submittedRef.current || expiredRef.current;
  /** 정답 수(응시용 문항이 싣는 개수, Q-26 A). 문항이 빠졌으면 1 */
  const answerCountOf = (qid: string): number => questions[ids.indexOf(qid)]?.question?.answerCount ?? 1;
  /** ord 고르기·해제(토글). 단일 정답은 다른 선지를 누르면 바꿔 고르고, 복수 정답은 정답 수까지만 (exam-pick) */
  const choose = (qid: string, ord: number) => {
    if (locked()) return;
    const step = toggleExamPick(answerOf(qid).selectedOrds, ord, answerCountOf(qid));
    if ("full" in step) return setFullId(qid);
    setFullId(null);
    update(qid, { selectedOrds: step.ords });
  };
  const clearChoice = (qid: string) => {
    if (locked() || answerOf(qid).selectedOrds.length === 0) return;
    setFullId(null);
    update(qid, { selectedOrds: [] });
  };
  const toggleConfused = (qid: string) => {
    if (locked()) return;
    update(qid, { confused: !answerOf(qid).confused });
  };
  const goTo = (i: number) => {
    setFullId(null);
    setIdx(Math.min(Math.max(0, i), total - 1));
  };
  // 문항이 바뀌면 화면 맨 위부터 — 머리 줄(←/→)과 새 문항 머리가 보이게(풀이 화면과 같다). 이동 경로(위·아래 버튼, 단축키, 답안지)가 모두 idx 를 바꾸므로 여기 한 곳에서.
  // 그리기 전(layout effect)에 옮겨 옛 위치에서 한 번 그려지는 튐을 막는다. 모바일 답안지 시트가 열려 있으면 뒤 본문을 움직이지 않는다.
  // 마지막으로 본 idx 와 비교하므로 첫 마운트(StrictMode 이중 실행 포함)·시트 닫힘에서는 스크롤하지 않는다
  const scrolledIdx = useRef(idx);
  useLayoutEffect(() => {
    if (scrolledIdx.current === idx) return;
    scrolledIdx.current = idx;
    if (!sheetOpen) window.scrollTo(0, 0);
  }, [idx, sheetOpen]);

  /**
   * 제출. 수동은 먼저 실패분을 다시 저장하고, 실패하면 멈춘다.
   * auto(마감 뒤)는 저장을 건너뛴다(DB 가 마감 뒤 저장을 거부) — 서버가 저장된 값으로 채점.
   * 수동 진행 중 마감이 오면 기록해 두었다가 수동이 실패하면 바로 auto 로 다시.
   */
  const submit = useCallback(
    async (auto: boolean) => {
      if (submittedRef.current) {
        if (auto) autoPendingRef.current = true;
        return;
      }
      submittedRef.current = true;
      setSubmitting(true);
      setSubmitError(null);
      let mode = auto;
      for (;;) {
        let error: string | null = null;
        if (mode) {
          for (const h of retryTimers.current.values()) window.clearTimeout(h);
          retryTimers.current.clear();
        } else if (!(await flushRef.current())) error = t("exam.run.save_failed_final");
        if (takenRef.current) return showTaken();
        if (!error) {
          const mine = submitSentRef.current;
          submitSentRef.current = true;
          const r = await track(submitExamAction({ sittingId: sitting.id })).catch(() => null);
          // 다른 곳에서 먼저 제출(manual)됐으면 알린다. 시간 초과 확정이거나, 응답을 못 받았던 내 제출이면 그대로 결과로
          if (r?.ok && r.data.alreadySubmitted && r.data.sitting.submitReason === "manual" && !mine) return showTaken();
          if (r && (r.ok || r.error === EXAM_ALREADY_SUBMITTED)) {
            setNavigating(true);
            return router.replace(resultHref);
          }
          if (takenRef.current) return showTaken(); // 기다리는 사이 저장이 "이미 제출" 을 받았다
          error = r && !r.ok ? r.error : t("quiz.sync_error");
        }
        if (!mode && autoPendingRef.current) {
          autoPendingRef.current = false;
          mode = true;
          continue;
        }
        submittedRef.current = false;
        setSubmitting(false);
        setSubmitError(error);
        return;
      }
    },
    [sitting.id, router, resultHref, t, showTaken, track],
  );

  /** [답안 제출] → 확인 모달(안 푼 번호 목록). 실제 제출은 모달의 확인. 마감 뒤(자동 제출 실패 재시도)는 모달 없이 */
  const requestSubmit = () => {
    setSheetOpen(false);
    if (expiredRef.current) return void submit(true);
    setSubmitError(null);
    setConfirmOpen(true);
  };
  /** 시간 0 — 모달 없이 즉시 제출(열려 있던 모달·시트는 닫는다) */
  const handleTimeout = useCallback(() => {
    if (takenRef.current) return; // 이미 제출 시트가 떠 있다 — 자동 제출 없음
    expiredRef.current = true;
    setConfirmOpen(false);
    setSheetOpen(false);
    setExpired(true);
    void submit(true);
  }, [submit]);

  /** 응시 중에만 머리 줄이 나가기 전에 묻는다(<html data-leave-guard="exam">, access leave-guard 가 읽는다). 마감·이미 제출이면 뗀다 */
  const active = !(expired || taken);
  useEffect(() => {
    if (!active) return;
    const html = document.documentElement;
    html.dataset.leaveGuard = "exam";
    return () => {
      delete html.dataset.leaveGuard;
    };
  }, [active]);

  const left = useExamCountdown(sitting.startedAt, sitting.durationSec, paper.serverNow, handleTimeout, taken);

  const answerList = useMemo(() => [...answers].map(([questionId, a]) => ({ questionId, selectedOrds: ordsOf(a), confused: a.confused })), [answers]);
  const unanswered = useMemo(() => unansweredNumbers(ids, answerList), [ids, answerList]);

  /** 화면 번호(선지 위치 1..) ↔ 저장 값(선지 ord). 문항이 빠졌으면 위치 = ord, 지금 선지에 없는 ord 는 뺀다 */
  const positionsOf = (i: number, ords: readonly number[]): number[] => {
    const q = questions[i]?.question;
    if (!q) return [...ords];
    return ords.map((o) => q.choices.findIndex((c) => c.ord === o) + 1).filter((p) => p > 0);
  };
  const ordAt = (i: number, pos: number): number | null => {
    const q = questions[i]?.question;
    if (!q) return null;
    return q.choices[pos - 1]?.ord ?? null;
  };

  const rows: OmrRow[] = questions.map((item, i) => {
    const qid = ids[i];
    const a = answers.get(qid) ?? EMPTY;
    return { number: item.number, selectedPositions: positionsOf(i, a.selectedOrds), choiceCount: item.question?.choices.length ?? 0, confused: a.confused, saveFailed: failed.has(qid) };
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

  // 시트는 모바일 전용 — 열린 채 md 이상으로 넓어지면 닫는다(본문 잠금이 남지 않게)
  useEffect(() => {
    if (!sheetOpen) return;
    const mq = window.matchMedia("(min-width: 768px)");
    const onChange = () => mq.matches && setSheetOpen(false);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [sheetOpen]);

  /** 단축키: 1~9·0(10번) 선지 고르기·해제, ←/→ 이동, Q 헷갈림. Enter 는 쓰지 않는다(오제출 방지). 입력 중·모달/시트 열림 중엔 무시 */
  useEffect(() => {
    if (confirmOpen || sheetOpen || expired || taken) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || expiredRef.current) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !e.shiftKey) {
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
      if (/^[0-9]$/.test(e.key)) {
        const c = cur?.question?.choices[e.key === "0" ? 9 : Number(e.key) - 1];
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
        <div className="flex items-center justify-between gap-2 text-xs">
          <h1 className="min-w-0 truncate font-semibold">{sitting.title}</h1>
          {/* 저장 중 표시는 이동 줄 밖에 둔다 — 고를 때마다 가운데 폭이 바뀌어 버튼이 흔들리지 않게 */}
          <span className="shrink-0 whitespace-nowrap text-muted" aria-live="polite">
            {pending > 0 ? t("exam.run.saving") : ""}
          </span>
        </div>
        {/* 머리: 큰 ← / → 를 문제 카드 위에 (풀이 화면과 같은 모양). 마지막 문항의 → 는 비활성 — 제출은 아래 고정 줄 */}
        <div className="flex items-center gap-2 text-sm text-muted">
          <button
            type="button"
            className="btn-secondary min-h-11 min-w-24 shrink-0 grow basis-0 px-3 text-lg leading-6 disabled:opacity-30"
            disabled={idx === 0}
            aria-label={t("common.prev")}
            title={t("common.prev")}
            onClick={() => goTo(idx - 1)}
          >
            ←
          </button>
          {/* 좁으면 가운데가 줄어든다(min-w-0 + truncate). 폰에서는 번호 위·남은 시간 아래로 쌓는다 */}
          <span className="flex min-w-0 shrink flex-col items-center overflow-hidden sm:flex-row sm:gap-2">
            <span className="min-w-0 max-w-full truncate tabular-nums" aria-live="polite">
              {t("exam.run.position", { n: idx + 1, total })}
            </span>
            <span className={`min-w-0 max-w-full truncate rounded-md px-0.5 py-0.5 font-mono text-xs tabular-nums sm:px-1.5 ${warnCls || "text-foreground"}`} aria-live="off">
              {left === null ? "\u00a0" : t("exam.run.remaining", { left: clock(left), total: clock(sitting.durationSec) })}
            </span>
          </span>
          <button
            type="button"
            className={`${curAnswer.selectedOrds.length > 0 ? "btn-primary" : "btn-secondary"} min-h-11 min-w-24 shrink-0 grow basis-0 px-3 text-lg leading-6 disabled:opacity-30`}
            disabled={idx + 1 >= total}
            aria-label={t("common.next")}
            title={t("common.next")}
            onClick={() => goTo(idx + 1)}
          >
            →
          </button>
        </div>
        {expired && <div className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">{t("exam.run.expired")}</div>}
        {cur && (
          <ExamQuestionCard
            key={curId}
            number={cur.number}
            question={cur.question}
            selectedOrds={curAnswer.selectedOrds}
            confused={curAnswer.confused}
            full={fullId === curId}
            saveFailed={failed.get(curId) ?? null}
            onSelect={(ord) => choose(curId, ord)}
            onClear={() => clearChoice(curId)}
            onToggleConfused={() => toggleConfused(curId)}
          />
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={idx === 0} onClick={() => goTo(idx - 1)}>
            {t("common.prev")}
          </button>
          <button type="button" className="btn-primary" disabled={idx + 1 >= total} onClick={() => goTo(idx + 1)}>
            {t("common.next")}
          </button>
        </div>
        <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-2 border-t border-border bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:mx-0 md:rounded-xl md:border">
          {submitError && !confirmOpen && (
            <span role="alert" className="min-w-0 flex-1 text-sm text-bad">
              {submitError}
            </span>
          )}
          <span className="hidden min-w-0 text-sm text-muted tabular-nums md:inline">{t("exam.run.unanswered", { k: unanswered.length, total })}</span>
          <button type="button" className="btn-secondary btn-sm shrink-0 whitespace-nowrap tabular-nums md:hidden" aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={() => setSheetOpen(true)}>
            {t("exam.run.sheet_progress", { done: answeredCount, total })}
          </button>
          <button type="button" className="btn-primary btn-sm shrink-0 whitespace-nowrap" disabled={submitting || taken} onClick={requestSubmit}>
            <PendingLabel phase={submitPhase}>{t("exam.run.submit")}</PendingLabel>
          </button>
          <PendingAnnouncer phase={submitPhase} />
        </div>
        <p className="hidden text-xs text-muted md:block">{t("exam.run.shortcuts_ten")}</p>
      </section>
      {/* 선지가 많은(6개 이상) 시험지는 버블 줄이 넓어지므로 최소 폭만 정한다 */}
      <aside className="sticky top-20 hidden min-w-56 shrink-0 md:block">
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
      <SlowToast show={slow && !taken && !navigating} />
      <ExamTakenSheet open={taken} resultHref={resultHref} listHref={listHref} onLeave={() => router.replace(listHref)} />
    </div>
  );
}
