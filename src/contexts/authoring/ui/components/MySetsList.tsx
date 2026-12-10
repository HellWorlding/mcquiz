"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import { deleteOutcome, type MySubject } from "../../application/my-sets";
import { deleteMySetAction } from "../actions";

export function MySetsList({ subjects }: { subjects: MySubject[] }) {
  const t = useT();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const shown = subjects.filter((s) => s.sets.length > 0 || s.creating);

  const remove = (setId: string, title: string) => {
    if (!window.confirm(t("authoring.mySets.confirm_delete", { title }))) return;
    startTransition(async () => {
      const r = await deleteMySetAction({ setId });
      if (!r.ok) return setMsg({ ok: false, text: r.error });
      const kind = deleteOutcome(r.data);
      const text =
        kind === "all"
          ? t("authoring.mySets.deleted_all", { n: r.data.deleted })
          : kind === "partial"
            ? t("authoring.mySets.deleted_partial", { n: r.data.deleted, kept: r.data.kept })
            : t("authoring.mySets.deleted_none", { kept: r.data.kept });
      setMsg({ ok: kind !== "none", text });
      router.refresh();
    });
  };

  if (shown.length === 0) return <p className="card text-muted">{t("authoring.mySets.empty")}</p>;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">{t("authoring.mySets.note")}</p>
      {msg && <p className={`card ${msg.ok ? "" : "text-warn"}`} role="status">{msg.text}</p>}
      {shown.map((s) => (
        <section key={s.id} className="flex flex-col gap-2">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold break-words">
            {s.name}
            {s.creating && <span className="badge">{t("authoring.mySets.status_creating")}</span>}
          </h2>
          <ul className="flex flex-col gap-2">
            {s.sets.map((x) => (
              <li key={x.id} className="card flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">{x.title}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
                    <span className="badge">{t("authoring.mySets.status_done")}</span>
                    <span>{t("common.count_questions", { n: x.questionCount })}</span>
                    <span>{x.createdAt.slice(0, 10)}</span>
                  </p>
                </div>
                <button type="button" className="btn-danger btn-sm min-h-11 min-w-16 px-4" disabled={pending} onClick={() => remove(x.id, x.title)}>
                  {t("common.delete")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
