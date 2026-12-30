"use client";
import { cleanExplanation } from "@/shared/labels";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Collection, Question } from "../../domain/types";
import { removeFromCollectionAction } from "../actions";
import { useT } from "@/shared/i18n/client";
import { Markdown, formatOf } from "@/shared/ui/Markdown";
import { correctOrds } from "../../domain/answer";

export function CollectionView({ collection, questions, canEdit, backHref }: { collection: Collection; questions: Question[]; canEdit: boolean; /** 과목 화면(문제 풀기) 주소 (키워드 주소) */ backHref: string }) {
  const router = useRouter();
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [removing, setRemoving] = useState<string | null>(null);

  const remove = (questionId: string) => {
    setRemoving(questionId);
    startTransition(async () => {
      await removeFromCollectionAction(collection.id, questionId);
      setRemoving(null);
      router.refresh();
    });
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <Link href={backHref} className="text-sm text-muted">
            {t("collection.back")}
          </Link>
          <h1 className="text-2xl font-bold">
            {collection.title}{" "}
            <span className={`badge ${collection.scope === "shared" ? "bg-accent-soft text-accent" : "bg-warn-soft text-warn"}`}>
              {collection.scope === "shared" ? t("start.shared") : t("start.private")}
            </span>
          </h1>
          <p className="text-sm text-muted">{t("common.count_questions", { n: questions.length })}</p>
        </div>
        {questions.length > 0 && (
          // 목록이 개념 확인 문항을 포함하므로 풀이에도 같은 정책(check=1)을 싣는다
          <div className="flex gap-2">
            <Link href={`/quiz?collection=${collection.id}&count=all&order=seq&check=1`} className="btn-secondary btn-sm">
              {t("start.in_order")}
            </Link>
            <Link href={`/quiz?collection=${collection.id}&count=all&order=random&check=1`} className="btn-primary btn-sm">
              {t("start.random")}
            </Link>
          </div>
        )}
      </div>

      {questions.length === 0 ? (
        <p className="card text-muted">{t("collection.empty")}</p>
      ) : (
        <ol className="card flex flex-col gap-3">
          {questions.map((q, i) => {
            // 정답 선지 전부 (복수 정답, 선지의 isCorrect)
            const right = new Set(correctOrds(q.choices));
            const corrects = q.choices.filter((c) => right.has(c.ord));
            return (
              <li key={q.id} className="border-t border-border pt-3 first:border-t-0 first:pt-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 gap-1 font-semibold">
                    <span className="shrink-0">{i + 1}.</span>
                    {q.kind === "check" && <span className="badge shrink-0 self-start border border-accent bg-card text-accent">{t("check.badge")}</span>}
                    <Markdown text={q.prompt} format={formatOf(q)} className="min-w-0 flex-1" />
                  </div>
                  {canEdit && (
                    <button className="btn-ghost btn-sm shrink-0 text-bad" disabled={pending && removing === q.id} onClick={() => remove(q.id)}>
                      {removing === q.id ? t("saved.removing") : t("collection.remove")}
                    </button>
                  )}
                </div>
                {corrects.length > 0 && (
                  <div className="mt-1 text-sm text-ok">
                    {t("common.answer")}:{" "}
                    {corrects.map((c, k) => (
                      <span key={c.ord}>
                        {k > 0 && " · "}
                        <Markdown text={c.text} format={formatOf(q)} inline />
                      </span>
                    ))}
                  </div>
                )}
                {corrects.map((c) => c.explanation && <Markdown key={c.ord} text={cleanExplanation(c.explanation)} format={formatOf(q)} className="mt-1 text-sm text-muted" />)}
                {q.explanation && <Markdown text={q.explanation} format={formatOf(q)} className="mt-1 text-sm text-muted" />}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
