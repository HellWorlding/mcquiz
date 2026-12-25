import Link from "next/link";
import { Fragment } from "react";
import { requireUser } from "@/contexts/access/server";
import { listSubjectsByActivity as listSubjects } from "@/contexts/learning/ui/loaders";
import { checkIdsAmong, listMyNotes } from "@/contexts/learning/ui/loaders";
import { CheckBadge } from "@/contexts/learning/ui/components/CheckBadge";
import { FontSizeControl, NoteBox } from "@/contexts/learning/ui/components/NoteBox";
import { cleanExplanation } from "@/shared/labels";
import { Markdown, formatOf } from "@/shared/ui/Markdown";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "메모" };

export default async function NotesPage({ searchParams }: { searchParams: Promise<{ subject?: string; unit?: string; group?: string }> }) {
  await requireUser("/notes");
  const t = await getT();
  const { subject, unit, group } = await searchParams;
  const subjects = await listSubjects();
  const current = subjects.find((s) => s.id === subject) ?? subjects[0] ?? null;
  const allNotes = await listMyNotes(current?.id ?? null);
  const checkIds = new Set(await checkIdsAmong(allNotes.map((n) => n.questionId)));

  // 대단원(최상위) 목록 + 선택
  const groupOptions: { key: string; label: string; count: number }[] = [];
  for (const n of allNotes) {
    if (!n.groupId) continue;
    const o = groupOptions.find((x) => x.key === n.groupId);
    if (o) o.count++;
    else groupOptions.push({ key: n.groupId, label: n.groupLabel ?? "", count: 1 });
  }
  const groupFilter = group && groupOptions.some((o) => o.key === group) ? group : null;
  const inGroup = groupFilter ? allNotes.filter((n) => n.groupId === groupFilter) : allNotes;
  // 단원 목록 (메모가 있는 단원만) + 선택
  const unitOptions: { key: string; label: string; count: number }[] = [];
  for (const n of inGroup) {
    const key = n.unitId ?? "__none__";
    const o = unitOptions.find((x) => x.key === key);
    if (o) o.count++;
    else unitOptions.push({ key, label: n.unitLabel, count: 1 });
  }
  const unitFilter = unit && unitOptions.some((o) => o.key === unit) ? unit : null;
  const notes = unitFilter ? inGroup.filter((n) => (n.unitId ?? "__none__") === unitFilter) : inGroup;
  const base = current ? `/notes?subject=${current.id}${groupFilter ? `&group=${groupFilter}` : ""}` : "/notes";

  // 단원별로 묶기
  const groups = new Map<string, typeof notes>();
  for (const n of notes) {
    const list = groups.get(n.unitLabel) ?? [];
    list.push(n);
    groups.set(n.unitLabel, list);
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t("notes.title")}</h1>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted">{t("notes.count", { n: notes.length })}</span>
          <FontSizeControl />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {subjects.map((s) => (
          <Link
            key={s.id}
            href={`/notes?subject=${s.id}`}
            className={`rounded-full border px-3 py-1 text-sm font-semibold ${s.id === current?.id ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
          >
            {s.name}
          </Link>
        ))}
      </div>
      {groupOptions.length > 0 && current && (
        <div className="flex flex-wrap gap-2 rounded-xl bg-card p-2">
          <span className="w-full text-xs font-semibold text-muted">{t("saved.group")}</span>
          <Link
            href={`/notes?subject=${current.id}`}
            className={`rounded-full border px-3 py-1 text-sm ${groupFilter === null ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
          >
            {t("common.all")} {allNotes.length}
          </Link>
          {groupOptions.map((o) => (
            <Link
              key={o.key}
              href={`/notes?subject=${current.id}&group=${o.key}`}
              className={`rounded-full border px-3 py-1 text-sm ${groupFilter === o.key ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
            >
              {o.label} {o.count}
            </Link>
          ))}
        </div>
      )}
      {unitOptions.length > 0 && current && (
        <div className="flex flex-wrap gap-2 rounded-xl bg-card p-2">
          <span className="w-full text-xs font-semibold text-muted">{groupOptions.length ? t("saved.subunit") : t("common.unit")}</span>
          <Link
            href={base}
            className={`rounded-full border px-3 py-1 text-sm ${unitFilter === null ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
          >
            {t("saved.all_units")} {inGroup.length}
          </Link>
          {unitOptions.map((o) => (
            <Link
              key={o.key}
              href={`${base}&unit=${o.key}`}
              className={`rounded-full border px-3 py-1 text-sm ${unitFilter === o.key ? "border-accent bg-accent-soft text-accent" : "border-border"}`}
            >
              {o.label} {o.count}
            </Link>
          ))}
        </div>
      )}
      {notes.length === 0 ? (
        <p className="card text-muted">{t("notes.empty")}</p>
      ) : (
        [...groups.entries()].map(([unit, items]) => (
          <div key={unit} className="card flex flex-col gap-4">
            <h2 className="font-bold">{unit}</h2>
            {items.map((n) => (
              <div key={n.questionId} className="flex flex-col gap-2 border-t border-border pt-3 first:border-t-0 first:pt-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 text-sm font-semibold">
                    <span className="mr-1 text-accent">{n.noLabel}</span>
                    {checkIds.has(n.questionId) && (
                      <span className="mr-1">
                        <CheckBadge />
                      </span>
                    )}
                    {n.topic && <span className="badge mr-1 bg-background text-muted">{n.topic}</span>}
                    <Markdown text={n.prompt} format={formatOf(n)} inline />
                  </div>
                  <Link href={`/quiz?ids=${n.questionId}`} className="btn-ghost btn-sm shrink-0">
                    {t("common.solve")}
                  </Link>
                </div>
                {n.correctTexts.length > 0 && (
                  <div className="text-xs text-ok">
                    {t("common.answer")}:{" "}
                    {n.correctTexts.map((text, i) => (
                      <Fragment key={i}>
                        {i > 0 && " · "}
                        <Markdown text={text} format={formatOf(n)} inline />
                      </Fragment>
                    ))}
                  </div>
                )}
                <NoteBox
                  questionId={n.questionId}
                  initial={n.content}
                  showFontControl={false}
                  importText={[n.explanation, n.sourceQuote ? `${t("quiz.evidence_label")}${n.sourcePage ? ` (${t("quiz.book_page", { n: n.sourcePage })})` : ""}: ${n.sourceQuote}` : null].filter(Boolean).join("\n\n") || null}
                />
                {(n.explanation || n.correctExplanations.length > 0 || n.sourceQuote) && (
                  <details className="rounded-lg bg-background px-3 py-2 text-sm">
                    <summary className="cursor-pointer text-muted">{t("notes.show_explanation")}</summary>
                    {n.correctExplanations.map((e, i) => (
                      <Markdown key={i} text={cleanExplanation(e)} format={formatOf(n)} className="mt-2 text-ok" />
                    ))}
                    {n.explanation && <Markdown text={n.explanation} format={formatOf(n)} className="mt-2" />}
                    {n.sourceQuote && (
                      <p className="mt-2 whitespace-pre-wrap text-muted">
                        {t("quiz.evidence_label")}{n.sourcePage ? ` · ${t("quiz.book_page", { n: n.sourcePage })}` : ""}: {n.sourceQuote}
                      </p>
                    )}
                  </details>
                )}
              </div>
            ))}
          </div>
        ))
      )}
    </section>
  );
}
