"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import type { HiddenKind } from "../../domain/hidden";
import { unhideItemAction } from "../actions";

export type HiddenRow = { kind: HiddenKind; targetId: string; /** 이름. 지워졌거나 볼 수 없으면 null */ label: string | null; /** 단원이면 과목 이름 */ context?: string | null };

/** 숨긴 항목 화면 (D-053): 목록과 "다시 보이기". 대분류·과목·단원 순 */
export function HiddenItemsView({ rows }: { rows: HiddenRow[] }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const unhide = (r: HiddenRow) =>
    start(async () => {
      setFailed(false);
      try {
        const res = await unhideItemAction({ kind: r.kind, targetId: r.targetId });
        if (res.ok) router.refresh();
        else setFailed(true);
      } catch {
        setFailed(true);
      }
    });
  return (
    <section className="flex flex-col gap-4">
      <Link href="/" className="self-start text-sm text-muted hover:text-accent">
        <span aria-hidden="true">‹</span> {t("hide.back")}
      </Link>
      <h1 className="text-2xl font-bold">{t("hide.title")}</h1>
      <p className="text-sm text-muted">{t("hide.desc")}</p>
      {failed && (
        <p role="alert" className="text-sm text-bad">
          {t("hide.unhide_failed")}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="card text-sm text-muted">{t("hide.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={`${r.kind}:${r.targetId}`} className="card flex items-center gap-3">
              <span className="badge shrink-0 bg-accent-soft text-accent">{t(`hide.kind_${r.kind}`)}</span>
              <span className="min-w-0 flex-1 break-keep [overflow-wrap:anywhere]">
                {r.label ?? <span className="text-muted">{t("hide.unknown")}</span>}
                {r.context && <span className="text-sm text-muted"> · {r.context}</span>}
              </span>
              <button type="button" className="btn-secondary btn-sm shrink-0" disabled={pending} onClick={() => unhide(r)}>
                {t("hide.unhide")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
