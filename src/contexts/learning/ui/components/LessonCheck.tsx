"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Markdown, formatOf } from "@/shared/ui/Markdown";
import { Medal } from "@/shared/ui/Medal";
import { cleanExplanation } from "@/shared/labels";
import { useT } from "@/shared/i18n/client";
import type { QuizQuestion } from "../../domain/types";
import { roundsLeft, type LessonProgress } from "../../domain/lesson-progress";
import { checkScore, completionKey, isFullRound, progressErrorKey, settleSaves, wrongIds, type CheckAnswer, type PendingSave } from "../../domain/lesson-check";
import { finishCheckRoundAction, recordAttemptAction, setConfusedAction } from "../actions";
import { choiceMark, cleanPicks, correctOrdsOf, gradeQuiz, pickChoice, pickTarget, shortcutIndex } from "../choice-pick";

/** 화면 답: 점수 계산(CheckAnswer)에 고른 선지 전부를 덧붙인다 (복수 정답) */
type Answer = CheckAnswer & { selectedOrds: number[] };

/**
 * 레슨 개념 확인 풀이 (학습 모드 15/19): 한 문항씩 풀고 바로 맞고 틀림·해설을 본다. 마지막 문항 뒤 "결과 보기" 가 한 바퀴를 마쳤다고 DB 에 알린다.
 * 수료는 화면에서 계산하지 않는다 — finishCheckRound 가 돌려준 진도(completedAt)만 쓴다.
 * 결과 화면: 로드맵으로 돌아가기(수료했으면 주 버튼) / 틀린 것 다시 풀기(그 문항만, 한 바퀴로 세지 않는다) / 처음부터 한 바퀴 더.
 * 풀이는 기존 attempts 기록 경로(recordAttemptAction)를 그대로 쓴다.
 */
export function LessonCheck({ lessonId, questions, initialProgress, backHref, next }: { lessonId: string; questions: QuizQuestion[]; initialProgress: LessonProgress | null; backHref: string; next: { href: string; title: string } | null }) {
  const t = useT();
  const allIds = useMemo(() => questions.map((q) => q.id), [questions]);
  const byId = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const [order, setOrder] = useState<string[]>(allIds);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  // 복수 정답 문항에서 정답 수만큼 고르기 전의 선지 (문항 id → ord). 풀이 화면과 같은 동작
  const [pending, setPending] = useState<Record<string, number[]>>({});
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<"run" | "result">("run");
  const [progress, setProgress] = useState<LessonProgress | null>(initialProgress);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  type SavePayload = { questionId: string; selectedOrds: number[]; confused: boolean };
  // 문항별 풀이 저장. 실패한 저장은 남겨 두었다가 바퀴를 마치기 전에 다시 보낸다
  const saves = useRef(new Map<string, PendingSave<SavePayload>>());
  // 문항별 풀이 기록 id (헷갈림 토글이 이 기록의 confused 를 바꾼다) · 이번 화면에서 헷갈림을 켠 문항
  const attemptIds = useRef(new Map<string, string>());
  const [confused, setConfused] = useState<Record<string, boolean>>({});
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const q = byId.get(order[idx] ?? "");
  const a = q ? answers[q.id] : undefined;
  const last = idx + 1 >= order.length;
  const correctSet = useMemo(() => new Set(q ? correctOrdsOf(q) : []), [q]);
  const multi = correctSet.size > 1;
  const picking = useMemo(() => (q ? cleanPicks(pending[q.id] ?? [], q.choices.map((c) => c.ord), pickTarget(q)) : []), [q, pending]);

  /** 저장 한 건. 실패해도 거부하지 않고 false (오류 문구는 화면에 낸다) */
  const save = useCallback(
    (payload: SavePayload): Promise<boolean> =>
      recordAttemptAction(payload)
        .then((r) => {
          if (!r.ok && mounted.current) setError(t(progressErrorKey(r.error)));
          if (r.ok && r.data) attemptIds.current.set(payload.questionId, r.data);
          return r.ok;
        })
        .catch(() => {
          if (mounted.current) setError(t("lesson.error.generic"));
          return false;
        }),
    [t],
  );

  const select = useCallback(
    (ord: number) => {
      if (!q || answers[q.id]) return;
      // 정답 수(k)만큼 고르기 전에는 고름·해제만, k 개가 되면 채점·저장 (단일 정답은 누르면 바로)
      const step = pickChoice(picking, ord, pickTarget(q));
      setPending((p) => ({ ...p, [q.id]: "pending" in step ? step.pending : [] }));
      if ("pending" in step) return;
      const selectedOrds = step.submit;
      setAnswers((s) => ({ ...s, [q.id]: { selectedOrd: selectedOrds[0], selectedOrds, correct: gradeQuiz(q, selectedOrds) === true } }));
      setError(null);
      const payload: SavePayload = { questionId: q.id, selectedOrds, confused: !!confused[q.id] };
      saves.current.set(q.id, { payload, promise: save(payload) });
    },
    [q, answers, picking, save, confused],
  );

  /** 헷갈림 토글: 풀이 기록이 저장된 뒤 그 기록의 confused 를 바꾼다 (문제 풀기 화면과 같은 setConfusedAction). 다시 보내야 할 저장이 있으면 그 값도 같이 바꾼다 */
  const toggleConfused = useCallback(async () => {
    if (!q || !answers[q.id]) return;
    const qid = q.id;
    const nextVal = !confused[qid];
    setConfused((s) => ({ ...s, [qid]: nextVal }));
    setError(null);
    const pending = saves.current.get(qid);
    if (pending) pending.payload.confused = nextVal;
    const saved = pending ? await pending.promise : true;
    const attemptId = attemptIds.current.get(qid);
    if (!saved || !attemptId) return; // 저장이 실패했으면 완료 전에 다시 보낼 때 payload 의 값이 들어간다
    try {
      const r = await setConfusedAction(attemptId, nextVal);
      if (!r.ok && mounted.current) {
        setConfused((s) => ({ ...s, [qid]: !nextVal }));
        setError(t(progressErrorKey(r.error)));
      }
    } catch {
      if (mounted.current) {
        setConfused((s) => ({ ...s, [qid]: !nextVal }));
        setError(t("lesson.error.generic"));
      }
    }
  }, [q, answers, confused, t]);

  const finish = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      // 풀이 기록이 다 들어간 뒤에 바퀴를 알린다. 저장 안 된 풀이가 있으면 완료 요청을 보내지 않는다 (다시 누르면 다시 보낸다)
      if (!(await settleSaves(saves.current, save))) return;
      setError(null);
      const r = await finishCheckRoundAction({ lessonId });
      if (!mounted.current) return;
      if (r.ok) {
        setProgress(r.data);
        setPhase("result");
      } else setError(t(progressErrorKey(r.error)));
    } catch {
      if (mounted.current) setError(t("lesson.error.generic"));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, [lessonId, t, save]);

  const goNext = useCallback(() => {
    if (!a) return;
    if (last) void finish();
    else setIdx((i) => i + 1);
  }, [a, last, finish]);

  const restart = (ids: string[]) => {
    setOrder(ids);
    setAnswers({});
    setPending({});
    setConfused({});
    attemptIds.current.clear();
    setIdx(0);
    setPhase("run");
    setError(null);
  };

  // 단축키: 1~9·0(10번) 선지, Enter·→ 다음 (글 입력 중이거나 조합키가 눌렸으면 무시)
  useEffect(() => {
    if (phase !== "run") return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || el?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const at = shortcutIndex(e.key);
      if (at !== null && q && q.choices[at]) {
        if (!e.repeat) select(q.choices[at].ord); // 누르고 있어도 토글이 되풀이되지 않게
      }
      else if ((e.key === "Enter" || e.key === "ArrowRight") && a && !busy) {
        if (el?.closest("button, a") && e.key === "Enter") return; // 버튼 위의 Enter 는 버튼이 처리
        goNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, q, a, busy, select, goNext]);

  if (questions.length === 0) return <p className="card text-center text-muted">{t("check.empty")}</p>;

  if (phase === "result") {
    const { correct, total } = checkScore(order, answers);
    const wrong = wrongIds(order, answers);
    const done = !!progress?.completedAt;
    const left = roundsLeft(progress);
    return (
      <section className="card flex flex-col gap-3" aria-live="polite">
        <h2 className="text-lg font-bold">{t("check.title")}</h2>
        <p className="text-2xl font-bold">{t("check.score", { correct, total })}</p>
        {done ? (
          <div className="flex items-center gap-3 rounded-xl bg-warn-soft p-3">
            <span className="size-14 shrink-0">
              <Medal />
            </span>
            <div className="min-w-0">
              <div className="font-bold">{t("check.complete")}</div>
              <p className="text-sm [overflow-wrap:anywhere]">{t(completionKey(progress?.completedReason ?? null))}</p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">{t("check.left_hint", { n: left })}</p>
        )}
        <p className="text-xs text-muted">{t("check.rounds", { n: progress?.checkRounds ?? 0 })}</p>
        {error && (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        )}
        {next && (
          <Link href={next.href} className={`${done ? "btn-primary" : "btn-secondary"} w-full py-3 text-lg`}>
            <span className="shrink-0">{t("lesson.next_lesson")}</span>
            <span className="min-w-0 truncate text-sm font-normal">{next.title}</span>
          </Link>
        )}
        <Link href={backHref} className={`${done && !next ? "btn-primary" : "btn-secondary"} w-full py-3 text-lg`}>
          {t("lesson.to_roadmap")}
        </Link>
        <div className="flex flex-wrap gap-2">
          {wrong.length > 0 && (
            <button type="button" className={done ? "btn-secondary" : "btn-primary"} onClick={() => restart(wrong)}>
              {t("check.retry_wrong")}
            </button>
          )}
          <button type="button" className={wrong.length > 0 || done ? "btn-secondary" : "btn-primary"} onClick={() => restart(allIds)}>
            {t("check.retry_all")}
          </button>
        </div>
      </section>
    );
  }

  if (!q) return null;
  const partial = !isFullRound(order, allIds);
  return (
    <section className="flex flex-col gap-3" aria-label={t("check.title")}>
      <div className="flex items-center justify-between gap-2 text-sm text-muted">
        <span className="font-semibold">{t("check.progress", { n: idx + 1, total: order.length })}</span>
        {partial && <span className="badge">{t("check.retry_label")}</span>}
      </div>
      <div className="card">
        {multi && (
          <p className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className="badge bg-accent-soft font-semibold text-accent">{t("quiz.multi_count", { n: correctSet.size })}</span>
            {!a && <span className="tabular-nums text-muted">{t("quiz.multi_hint", { picked: picking.length, n: correctSet.size })}</span>}
          </p>
        )}
        <Markdown text={q.prompt} format={formatOf(q)} className="text-xl font-semibold leading-relaxed [overflow-wrap:anywhere]" />
        <ul className="mt-4 flex flex-col gap-2">
          {q.choices.map((c, i) => {
            const picked = !!a?.selectedOrds.includes(c.ord);
            const isAns = correctSet.has(c.ord);
            const held = !a && picking.includes(c.ord);
            const mark = a && multi ? choiceMark(isAns, picked) : "rest";
            let cls = held ? "border-accent bg-accent-soft" : "border-border bg-card";
            if (a) cls = mark === "missed" ? "border-dashed border-ok bg-card" : isAns ? "border-ok bg-ok-soft" : picked ? "border-bad bg-bad-soft" : "border-border opacity-70";
            return (
              <li key={c.ord}>
                <button
                  type="button"
                  onClick={() => select(c.ord)}
                  disabled={!!a}
                  aria-label={t("check.choice_n", { n: i + 1 })}
                  aria-pressed={multi && !a ? held : undefined}
                  // 이름은 "n번 선지"(aria-label) 라서 정답·오답 표시 글은 설명으로 잇는다
                  aria-describedby={mark !== "rest" ? `mark-${q.id}-${c.ord}` : undefined}
                  className={`w-full min-w-0 rounded-xl border-2 px-4 py-3 text-left text-lg transition ${cls} ${a ? "" : "hover:border-accent active:scale-[0.99]"}`}
                >
                  <span className="mr-2 font-bold text-muted">{i + 1}</span>
                  <Markdown text={c.text} format={formatOf(q)} inline className="[overflow-wrap:anywhere]" />
                  {mark !== "rest" && (
                    <span id={`mark-${q.id}-${c.ord}`} className={`ml-2 inline-block text-sm font-semibold ${mark === "wrong" ? "text-bad" : "text-ok"}`}>
                      {t(mark === "correct" ? "quiz.mark_correct" : mark === "wrong" ? "quiz.mark_wrong" : "quiz.mark_missed")}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {a && (
          <div className="mt-3 flex flex-col gap-2">
            <div className={`text-lg font-bold ${a.correct ? "text-ok" : correctSet.size === 0 ? "text-warn" : "text-bad"}`}>{a.correct ? t("quiz.correct") : correctSet.size === 0 ? t("quiz.ungraded") : t("quiz.wrong")}</div>
            {q.explanation && (
              <div className="rounded-xl bg-background p-3">
                <Markdown text={q.explanation} format={formatOf(q)} className="text-base [overflow-wrap:anywhere]" />
              </div>
            )}
            {q.choices
              .filter((c) => a.selectedOrds.includes(c.ord) || correctSet.has(c.ord))
              .map((c) => ({ c, ex: cleanExplanation(c.explanation) }))
              .filter((x) => x.ex)
              .map(({ c, ex }) => (
                <div key={c.ord} className={`text-sm ${correctSet.has(c.ord) ? "text-ok" : "text-bad"}`}>
                  <span className="mr-1 font-bold">{q.choices.findIndex((x) => x.ord === c.ord) + 1}</span>
                  <Markdown text={ex} format={formatOf(q)} inline />
                </div>
              ))}
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      {a && (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className={`btn-sm rounded-xl border px-3 py-2 font-semibold ${confused[q.id] ? "border-warn bg-warn-soft text-warn" : "border-border"}`}
            aria-pressed={!!confused[q.id]}
            onClick={() => void toggleConfused()}
          >
            {confused[q.id] ? t("quiz.confused_on") : t("quiz.confused")}
          </button>
          <button type="button" className="btn-primary" disabled={busy} onClick={goNext}>
            {last ? t("check.finish") : t("check.next")}
          </button>
        </div>
      )}
      {!a && last && <p className="text-center text-sm text-muted">{t("check.finish_hint")}</p>}
    </section>
  );
}
