"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import { startExamAction } from "../actions";
import type { ExamStartView } from "../loaders";
import { EXAM_DURATION_STEP_SEC, EXAM_MAX_DURATION_SEC, EXAM_MIN_DURATION_SEC, isValidDurationSec, remainingSec } from "../../domain/mock-exam";

const STEP_MIN = EXAM_DURATION_STEP_SEC / 60;
const MIN_MIN = EXAM_MIN_DURATION_SEC / 60;
const MAX_MIN = EXAM_MAX_DURATION_SEC / 60;

/** 범위 안이면 가장 가까운 5분 단위로, 범위 밖·숫자 아님은 그대로 둔다 (시작 버튼이 막는다) */
function snapMinutes(raw: string): string {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n) || n < MIN_MIN || n > MAX_MIN) return raw;
  return String(Math.min(MAX_MIN, Math.max(MIN_MIN, Math.round(n / STEP_MIN) * STEP_MIN)));
}

function mmss(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

type Props = { view: ExamStartView; serverNow: string };

/** 모의고사 시작 전 화면: 시험 이름·문항 수·시간 조정·안내·시작 (열린 응시가 있으면 이어서 응시만) */
export function ExamStart({ view, serverNow }: Props) {
  const t = useT();
  const router = useRouter();
  const { subject, set, questionCount, defaults } = view;
  const [minutes, setMinutes] = useState(String(Math.round(defaults.durationSec / 60)));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const minNum = Number(minutes);
  const toSec = (m: string) => (m.trim() === "" ? NaN : Number(m) * 60);
  // 범위 안의 어긋난 값(12분 등)은 제출 때 5분 단위로 맞춰지므로 유효로 본다 (Enter 암묵 제출이 막히지 않게)
  const valid = isValidDurationSec(toSec(snapMinutes(minutes)));
  const hasQuestions = questionCount > 0;
  const open = defaults.open;
  const openLeft = open ? remainingSec(open, serverNow) : 0;

  const bump = (dir: 1 | -1) => {
    const base = Number.isFinite(minNum) && minutes.trim() !== "" ? Math.round(minNum / STEP_MIN) * STEP_MIN : defaults.durationSec / 60;
    setMinutes(String(Math.min(MAX_MIN, Math.max(MIN_MIN, base + dir * STEP_MIN))));
    setError(null);
  };

  const begin = (e: React.FormEvent) => {
    e.preventDefault();
    if (pending || !hasQuestions) return;
    // Enter 로 바로 제출해도 5분 단위로 먼저 맞춘 뒤 판단한다
    const snapped = snapMinutes(minutes);
    if (snapped !== minutes) setMinutes(snapped);
    const durationSec = toSec(snapped);
    if (!isValidDurationSec(durationSec)) return;
    setError(null);
    startTransition(async () => {
      const r = await startExamAction({ setId: set.id, durationSec });
      if (r.ok) {
        window.dispatchEvent(new CustomEvent("mcquiz:nav-start")); // 위쪽 진행 막대를 바로 켠다 (app/_ui/NavProgress)
        router.push(`/exam/${r.data.sittingId}`);
      } else setError(r.error);
    });
  };

  const examName = `${set.title} · ${subject.name}`;
  const rowCls = "flex flex-col gap-1 border-b border-border py-3 last:border-b-0 sm:grid sm:grid-cols-[7rem_1fr] sm:items-center sm:gap-4";

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <h1 className="text-2xl font-bold">{t("exam.start.heading")}</h1>
      <form onSubmit={begin} noValidate className="card flex flex-col gap-4">
        <dl className="flex flex-col">
          <div className={rowCls}>
            <dt className="text-sm font-medium text-muted">{t("exam.start.name")}</dt>
            <dd className="font-semibold break-words [overflow-wrap:anywhere]">{examName}</dd>
          </div>
          <div className={rowCls}>
            <dt className="text-sm font-medium text-muted">{t("exam.start.count")}</dt>
            <dd className="font-semibold tabular-nums">{questionCount}</dd>
          </div>
          <div className={rowCls}>
            <dt className="text-sm font-medium text-muted">
              {open ? t("exam.start.time") : <label htmlFor="exam-minutes">{t("exam.start.time")}</label>}
            </dt>
            <dd>
              {open ? (
                <span className="font-semibold tabular-nums">{t("exam.start.minutes", { n: Math.round(open.durationSec / 60) })}</span>
              ) : (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <button type="button" className="btn-secondary btn-sm shrink-0 tabular-nums focus-visible:ring-2 focus-visible:ring-accent" aria-label={t("exam.start.minus")} onClick={() => bump(-1)} disabled={pending}>
                      −{STEP_MIN}
                    </button>
                    <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
                      <input
                        id="exam-minutes"
                        className="input min-w-0 text-center tabular-nums sm:w-28"
                        type="number"
                        inputMode="numeric"
                        min={MIN_MIN}
                        max={MAX_MIN}
                        step={STEP_MIN}
                        value={minutes}
                        aria-invalid={!valid}
                        aria-describedby="exam-minutes-help"
                        disabled={pending}
                        onChange={(e) => {
                          setMinutes(e.target.value);
                          setError(null);
                        }}
                        onBlur={() => setMinutes((m) => snapMinutes(m))}
                      />
                      <span className="shrink-0 text-sm text-muted">{t("exam.start.unit_min")}</span>
                    </div>
                    <button type="button" className="btn-secondary btn-sm shrink-0 tabular-nums focus-visible:ring-2 focus-visible:ring-accent" aria-label={t("exam.start.plus")} onClick={() => bump(1)} disabled={pending}>
                      +{STEP_MIN}
                    </button>
                  </div>
                  <p id="exam-minutes-help" aria-live="polite" className={`text-xs ${valid ? "text-muted" : "font-semibold text-bad"}`}>
                    {t("exam.start.time_help")}
                  </p>
                </div>
              )}
            </dd>
          </div>
        </dl>

        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
          <li>{t("exam.start.notice_1")}</li>
          <li>{t("exam.start.notice_2")}</li>
          <li>{t("exam.start.notice_3")}</li>
        </ul>

        {open ? (
          <div className="flex flex-col gap-3">
            {openLeft > 0 ? (
              <>
                <p className="text-sm font-semibold" role="status">
                  {t("exam.start.in_progress", { time: mmss(openLeft) })}
                </p>
                <Link href={`/exam/${open.id}`} className="btn-primary w-full py-4 text-lg focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2">
                  {t("exam.start.resume")}
                </Link>
              </>
            ) : (
              // 마감 뒤 유예 구간: 곧 시간 초과로 확정되므로 결과로 보낸다
              <>
                <p className="text-sm font-semibold" role="status">
                  {t("exam.run.expired")}
                </p>
                <Link href={`/exam/${open.id}/result`} className="btn-primary w-full py-4 text-lg focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2">
                  {t("exam.result.title")}
                </Link>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {!hasQuestions && (
              <p role="status" className="text-sm font-semibold text-bad">
                {t("exam.start.no_questions")}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm font-semibold text-bad">
                {error}
              </p>
            )}
            <button type="submit" className="btn-primary w-full py-4 text-lg focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2" disabled={!valid || !hasQuestions || pending} aria-busy={pending}>
              {pending ? t("common.loading") : t("exam.start.begin")}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
