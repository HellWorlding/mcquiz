"use client";
import { useState } from "react";
import { useT } from "@/shared/i18n/client";
import { starredOnly, type SummaryKeyword, type SummarySection, type SummaryView } from "../../domain/summary";

/**
 * 키워드 요약 (/learn/summary/[id]): 맨 위 결론, 단원 바로가기(앵커), 단원별 키워드(★)·원문 펼치기·마무리, 과목 마무리.
 * ★만 보기는 화면 안에서만 바꾼다(서버 다시 읽기 없음). 본문은 마크다운이 아니라 글자 그대로 그린다.
 */
export function KeywordSummaryView({ subjectName, view }: { subjectName: string; view: SummaryView }) {
  const t = useT();
  const [starOnly, setStarOnly] = useState(false);
  const sections = starOnly ? starredOnly(view.sections) : view.sections;
  const empty = !view.conclusion && !view.wrapUp && view.sections.length === 0;

  return (
    <article className="flex flex-col gap-4">
      <div id="summary-top" className="flex flex-col gap-1">
        {/* 뒤로 링크는 두지 않는다: 과목이 하나면 /learn/summary 가 다시 이 화면으로 넘긴다(문제 풀기·모의고사 화면과 같게) */}
        <p className="text-sm text-muted">{t("learn.mode.summary")}</p>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{subjectName}</h1>
        {view.hasDraft && <span className="badge self-start bg-warn-soft text-warn">{t("summary.draft")}</span>}
      </div>

      {empty ? (
        <p className="card text-center text-muted">{t("summary.empty")}</p>
      ) : (
        <>
          {view.conclusion && (
            <section className="card border-accent/40 bg-accent-soft/30" aria-labelledby="summary-conclusion">
              <h2 id="summary-conclusion" className="text-sm font-semibold text-accent">
                {t("summary.conclusion")}
              </h2>
              <p className="mt-1 whitespace-pre-line break-anywhere text-lg font-semibold leading-relaxed">{view.conclusion}</p>
            </section>
          )}

          {view.sections.length > 0 && (
            <div className="sticky top-14 z-10 -mx-4 flex flex-col gap-2 border-b border-border bg-background/95 px-4 py-2 backdrop-blur md:mx-0 md:rounded-xl md:border">
              <div className="flex items-center justify-between gap-2">
                <button type="button" className={`btn-sm ${starOnly ? "btn-primary" : "btn-secondary"}`} aria-pressed={starOnly} onClick={() => setStarOnly((v) => !v)}>
                  {t("summary.star_only")}
                </button>
                <a href="#summary-top" className="text-sm text-muted hover:text-accent">
                  {t("summary.to_top")}
                </a>
              </div>
              {sections.length > 1 && (
                <nav aria-label={t("summary.units_nav")} className="-mx-1 flex gap-1 overflow-x-auto pb-1">
                  {sections.map((s) => (
                    <a key={s.anchor} href={`#${s.anchor}`} className="badge shrink-0 border border-border bg-card px-3 py-1 text-sm font-medium hover:border-accent">
                      {s.path[s.path.length - 1] ?? "—"}
                    </a>
                  ))}
                </nav>
              )}
            </div>
          )}

          {starOnly && sections.length === 0 && <p className="card text-center text-muted">{t("summary.star_empty")}</p>}
          {sections.map((s) => (
            <SectionCard key={s.anchor} section={s} />
          ))}

          {view.wrapUp && (
            <section className="card" aria-labelledby="summary-wrap-up">
              <h2 id="summary-wrap-up" className="text-sm font-semibold text-muted">
                {t("summary.wrap_up")}
              </h2>
              <p className="mt-1 whitespace-pre-line break-anywhere leading-relaxed">{view.wrapUp}</p>
            </section>
          )}
        </>
      )}
    </article>
  );
}

function SectionCard({ section }: { section: SummarySection }) {
  const t = useT();
  return (
    <section id={section.anchor} className="card scroll-mt-32" aria-labelledby={`${section.anchor}-h`}>
      <h2 id={`${section.anchor}-h`} className="min-w-0 break-anywhere text-lg font-bold">
        {section.path.length > 1 && <span className="font-medium text-muted">{section.path.slice(0, -1).join(" › ")} › </span>}
        {section.path[section.path.length - 1] ?? "—"}
      </h2>
      {section.keywords.length > 0 && (
        <ul className="mt-3 flex flex-col divide-y divide-border">
          {section.keywords.map((k, i) => (
            <KeywordItem key={`${i}-${k.term}`} k={k} />
          ))}
        </ul>
      )}
      {section.wrapUp && (
        <p className="mt-3 whitespace-pre-line break-anywhere rounded-xl bg-background px-3 py-2 text-sm leading-relaxed">
          <span className="font-semibold text-muted">{t("summary.wrap_up")} · </span>
          {section.wrapUp}
        </p>
      )}
    </section>
  );
}

function KeywordItem({ k }: { k: SummaryKeyword }) {
  const t = useT();
  return (
    <li className="flex flex-col gap-1 py-2.5">
      <p className="min-w-0 break-anywhere">
        {k.star && (
          <span className="mr-1 text-warn" role="img" aria-label={k.level === 2 ? `${t("summary.starred")} 2` : t("summary.starred")}>
            {k.level === 2 ? "★★" : "★"}
          </span>
        )}
        <strong className="font-semibold">{k.term}</strong>
        {k.desc && <span className="text-muted"> — </span>}
        {k.desc && <span className="whitespace-pre-line">{k.desc}</span>}
      </p>
      {k.source && (
        <details className="group text-sm">
          <summary className="cursor-pointer select-none text-accent">{t("summary.show_source")}</summary>
          <blockquote className="mt-1 whitespace-pre-line break-anywhere border-l-2 border-border pl-3 text-muted">{k.source}</blockquote>
        </details>
      )}
    </li>
  );
}
