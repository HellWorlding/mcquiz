"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useT } from "@/shared/i18n/client";
import { MAX_VARIANTS_PER_REQUEST } from "../../domain/variant-request";
import { createVariantsAction } from "../actions";
import { countOptions, failureKey, summarize, type VariantSummary } from "../variant-view";

type Done = { kind: "ok"; summary: VariantSummary; reused: boolean } | { kind: "error"; key: ReturnType<typeof failureKey> };

/**
 * "비슷한 문제 만들기" 버튼 + 개수 시트 + 결과. src/app 이 저장함·결과 화면의 슬롯에 꽂는다.
 * 한도·비용 계산은 서버가 한다(화면은 개수 상한만 안다). requestId 는 시트를 열 때마다 새로 만든다 — 같은 시트에서 다시 눌러도 같은 작업이다(멱등).
 */
export function VariantButton({ subjectId, questionIds }: { subjectId: string; questionIds: string[] }) {
  void subjectId;
  const t = useT();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(1);
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState<Done | null>(null);
  const requestId = useRef("");

  const options = countOptions(questionIds.length);
  const tooMany = questionIds.length > MAX_VARIANTS_PER_REQUEST;
  const perQuestion = Math.min(count, options.length || 1);

  const openSheet = () => {
    requestId.current = crypto.randomUUID();
    setCount(1);
    setDone(null);
    setOpen(true);
  };
  const close = () => {
    if (!pending) setOpen(false);
  };
  const make = () =>
    startTransition(async () => {
      const r = await createVariantsAction({ requestId: requestId.current, items: questionIds.map((questionId) => ({ questionId, count: perQuestion })) });
      if (r.ok) setDone({ kind: "ok", summary: summarize(r.data), reused: r.data.reused });
      else setDone({ kind: "error", key: failureKey("code" in r ? r.code : undefined) });
    });

  return (
    <>
      <button type="button" className="btn-secondary btn-sm disabled:opacity-40" disabled={questionIds.length === 0} onClick={openSheet}>
        {t("authoring.variant.button")}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label={t("authoring.variant.title")} onClick={close}>
          <div className="card flex max-h-[85vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-b-none sm:rounded-b-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="break-words text-lg font-bold">{t("authoring.variant.title")}</h2>
            {done?.kind === "ok" ? (
              <Result done={done} onClose={() => setOpen(false)} />
            ) : (
              <>
                <p className="text-sm text-muted">{t("authoring.variant.picked", { n: questionIds.length })}</p>
                {tooMany ? (
                  <p className="text-sm text-bad">{t("authoring.variant.too_many", { n: MAX_VARIANTS_PER_REQUEST })}</p>
                ) : (
                  <>
                    <div>
                      <span className="label">{t("authoring.variant.count")}</span>
                      <div className="mt-1 flex flex-wrap gap-2">
                        {options.map((n) => (
                          <button
                            key={n}
                            type="button"
                            disabled={pending}
                            onClick={() => setCount(n)}
                            className={`rounded-full border px-3 py-1 text-sm font-semibold ${n === perQuestion ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
                          >
                            {t("authoring.variant.count_n", { n })}
                          </button>
                        ))}
                      </div>
                      <p className="mt-2 text-sm">{t("authoring.variant.total", { n: perQuestion * questionIds.length })}</p>
                    </div>
                    <p className="text-xs text-muted">{t("authoring.variant.note")}</p>
                  </>
                )}
                {done?.kind === "error" && <p className="break-words text-sm text-bad">{t(done.key)}</p>}
                <div className="flex justify-end gap-2">
                  <button type="button" className="btn-ghost btn-sm" disabled={pending} onClick={close}>
                    {t("common.cancel")}
                  </button>
                  <button type="button" className="btn-primary btn-sm disabled:opacity-40" disabled={pending || tooMany || questionIds.length === 0} onClick={make}>
                    {pending ? t("authoring.variant.making") : t("authoring.variant.make")}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Result({ done, onClose }: { done: Extract<Done, { kind: "ok" }>; onClose: () => void }) {
  const t = useT();
  const { summary, reused } = done;
  return (
    <>
      <p className="font-semibold">{summary.added > 0 ? t("authoring.variant.done_added", { n: summary.added }) : t("authoring.variant.none_added")}</p>
      {reused && <p className="text-xs text-muted">{t("authoring.variant.reused")}</p>}
      {summary.failed > 0 && (
        <div className="text-sm text-muted">
          <p>{t("authoring.variant.done_failed", { n: summary.failed })}</p>
          <ul className="mt-1 list-disc pl-5">
            {summary.reasons.map((r) => (
              <li key={r.key}>{t(r.key, { n: r.n })}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-ghost btn-sm" onClick={onClose}>
          {t("authoring.variant.close")}
        </button>
        {summary.added > 0 && (
          <Link href={`/quiz?ids=${summary.questionIds.join(",")}`} className="btn-primary btn-sm">
            {t("authoring.variant.solve_now")}
          </Link>
        )}
      </div>
    </>
  );
}
