"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/shared/i18n/client";
import { MAX_VARIANTS_PER_REQUEST } from "../../domain/variant-request";
import { createVariantsAction } from "../actions";
import { FOCUSABLE, inertOthers, lockScroll, nextTabTarget } from "../modal-rules";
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
  const inflight = useRef(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const portalRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<() => void>(() => {});

  const options = countOptions(questionIds.length);
  const tooMany = questionIds.length > MAX_VARIANTS_PER_REQUEST;
  const perQuestion = Math.min(count, options.length || 1);

  const openSheet = () => {
    setCount(1);
    setDone(null);
    setOpen(true);
  };
  // 생성 중에는 배경·Esc 로 닫히지 않는다
  const close = () => {
    if (!pending) setOpen(false);
  };
  useEffect(() => {
    closeRef.current = close;
  });
  // 열릴 때 제목으로 포커스, Esc 로 닫기, 닫힐 때 버튼으로 포커스 되돌림
  useEffect(() => {
    if (!open) return;
    const opener = openerRef.current;
    titleRef.current?.focus();
    // 배경 스크롤 잠금
    const unlock = lockScroll(document.body.style);
    // 한계: 열 때 이미 있던 body 자식에만 inert 를 건다(열린 동안 새로 붙는 노드는 대상 아님 — 현재 그런 노드 없음)
    // 배경은 inert(포커스·스크린리더 차단). 시트는 body 로 포털돼 있어 시트 바깥 형제만 막는다
    const root = portalRef.current;
    const unInert = root ? inertOthers(document.body.children as unknown as Iterable<HTMLElement>, root) : () => {};
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      // 포커스 트랩: 시트 안 포커스 가능한 요소 사이만 순환. 없으면(생성 중 버튼이 꺼진 때) 시트 자체에 붙잡는다
      const box = boxRef.current;
      if (!box) return;
      const els = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const at = box.contains(document.activeElement) ? els.indexOf(document.activeElement as HTMLElement) : -1;
      const move = nextTabTarget({ count: els.length, at, shift: e.shiftKey });
      if (!move) return;
      e.preventDefault();
      if (move === "box") box.focus();
      else if (move === "first") els[0].focus();
      else els[els.length - 1].focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      unlock();
      unInert();
      opener?.focus();
    };
  }, [open]);
  // 요청 id 는 "만들기" 를 누를 때마다 새로 만든다(실패 뒤 재시도가 이전 실패를 받지 않게). 같은 클릭의 중복 전송만 막는다
  const make = () => {
    if (inflight.current) return;
    inflight.current = true;
    startTransition(async () => {
      const r = await createVariantsAction({ requestId: crypto.randomUUID(), items: questionIds.map((questionId) => ({ questionId, count: perQuestion })) });
      if (r.ok) setDone({ kind: "ok", summary: summarize(r.data), reused: r.data.reused });
      else setDone({ kind: "error", key: failureKey("code" in r ? r.code : undefined) });
      inflight.current = false;
    });
  };

  return (
    <>
      <button ref={openerRef} type="button" className="btn-secondary btn-sm min-h-11 disabled:opacity-40" disabled={questionIds.length === 0} onClick={openSheet}>
        {t("authoring.variant.button")}
      </button>
      {open && createPortal(
        <div ref={portalRef} className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label={t("authoring.variant.title")} onClick={close}>
          <div ref={boxRef} tabIndex={-1} aria-busy={pending} className="card outline-none flex max-h-[85vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-b-none sm:rounded-b-xl" onClick={(e) => e.stopPropagation()}>
            <h2 ref={titleRef} tabIndex={-1} className="break-words text-lg font-bold outline-none">{t("authoring.variant.title")}</h2>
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
                      <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label={t("authoring.variant.count")}>
                        {options.map((n) => (
                          <button
                            key={n}
                            type="button"
                            role="radio"
                            aria-checked={n === perQuestion}
                            disabled={pending}
                            onClick={() => setCount(n)}
                            className={`min-h-11 min-w-11 rounded-full border px-3 py-1 text-sm font-semibold ${n === perQuestion ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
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
                {done?.kind === "error" && <p role="alert" className="break-words text-sm text-bad">{t(done.key)}</p>}
                <div className="flex justify-end gap-2">
                  <button type="button" className="btn-ghost btn-sm min-h-11" disabled={pending} onClick={close}>
                    {t("common.cancel")}
                  </button>
                  <span role="status" className="sr-only">{pending ? t("authoring.variant.making") : ""}</span>
                  <button type="button" className="btn-primary btn-sm min-h-11 disabled:opacity-40" disabled={pending || tooMany || questionIds.length === 0} onClick={make}>
                    {pending ? t("authoring.variant.making") : t("authoring.variant.make")}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

function Result({ done, onClose }: { done: Extract<Done, { kind: "ok" }>; onClose: () => void }) {
  const t = useT();
  const { summary, reused } = done;
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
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
        <button type="button" className="btn-ghost btn-sm min-h-11" onClick={onClose}>
          {t("authoring.variant.close")}
        </button>
        {summary.added > 0 && (
          <Link href="/account/sets" className="btn-ghost btn-sm inline-flex min-h-11 items-center">
            {t("authoring.mySets.link")}
          </Link>
        )}
        {summary.added > 0 && (
          <Link href={`/quiz?ids=${summary.questionIds.join(",")}`} className="btn-primary btn-sm inline-flex min-h-11 items-center">
            {t("authoring.variant.solve_now")}
          </Link>
        )}
      </div>
    </div>
  );
}
