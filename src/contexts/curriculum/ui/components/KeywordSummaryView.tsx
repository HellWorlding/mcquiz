import Link from "next/link";
import { getT } from "@/shared/i18n/server";
import type { SummaryKeyword, SummarySection, SummaryView } from "../../domain/summary";
import { summaryUnitPath, type SummaryPickItem, type SummaryUnitChoice } from "../../domain/summary-unit";
import { StarOnlyScope, UnitPickerRow } from "./SummaryIslands";

type T = Awaited<ReturnType<typeof getT>>;

/** ★만 보기를 켜면 숨길 칸 (StarOnlyScope 가 감싼 영역에 켜는 data-star-only) */
const HIDE_WHEN_STAR_ONLY = "group-data-[star-only]/star:hidden";
const hasStar = (s: SummarySection) => s.keywords.some((k) => k.star);

/**
 * 키워드 요약 (/learn/summary/[id]?unit=…): 1강씩 본다 (2026-12-26 결정). 맨 위 단원 고르기 줄(요약 없는 단원은 흐리게),
 * 고른 단원의 키워드(★)·원문 펼치기·마무리, 아래 이전·다음 단원. 기본 화면(첫 단원)에는 과목 결론·마무리도 보인다.
 * 요약 있는 단원이 하나 이하면 고르기 줄 없이 예전처럼 한 화면. 서버 컴포넌트 — ★만 보기만 작은 클라이언트 섬(StarOnlyScope).
 * 본문은 마크다운이 아니라 글자 그대로 그린다.
 */
export async function KeywordSummaryView({ subjectId, subjectName, view, choice }: { subjectId: string; subjectName: string; view: SummaryView; choice: SummaryUnitChoice }) {
  const t = await getT();
  const empty = !view.conclusion && !view.wrapUp && view.sections.length === 0;
  const picking = choice.items.length > 0;
  // 고르기 줄이 없는 화면(요약 있는 단원 하나 + 단원을 못 찾은 칸들)은 예전처럼 칸 바로가기를 단다
  const anchors =
    !picking && view.sections.length > 1 ? (
      <nav aria-label={t("summary.units_nav")} className="-mx-1 flex gap-1 overflow-x-auto pb-1">
        {view.sections.map((s) => (
          <a key={s.anchor} href={`#${s.anchor}`} className={`badge shrink-0 border border-border bg-card px-3 py-1 text-sm font-medium hover:border-accent ${hasStar(s) ? "" : HIDE_WHEN_STAR_ONLY}`}>
            {s.path[s.path.length - 1] ?? "—"}
          </a>
        ))}
      </nav>
    ) : undefined;

  return (
    <article className="flex flex-col gap-4">
      <div id="summary-top" className="flex flex-col gap-1">
        {/* 뒤로 링크는 두지 않는다: 과목이 하나면 /learn/summary 가 다시 이 화면으로 넘긴다(문제 풀기·모의고사 화면과 같게) */}
        <p className="text-sm text-muted">{t("learn.mode.summary")}</p>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{subjectName}</h1>
        {view.hasDraft && <span className="badge self-start bg-warn-soft text-warn">{t("summary.draft")}</span>}
      </div>

      {picking && (
        <UnitPickerRow label={t("summary.units_nav")}>
          {choice.items.map((i) => (
            <PickChip key={i.id} subjectId={subjectId} item={i} current={i.id === choice.selected} />
          ))}
        </UnitPickerRow>
      )}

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
            <StarOnlyScope nav={anchors}>
              {!view.sections.some(hasStar) && <p className="card hidden text-center text-muted group-data-[star-only]/star:block">{t("summary.star_empty")}</p>}
              {view.sections.map((s) => (
                <SectionCard key={s.anchor} section={s} t={t} />
              ))}
            </StarOnlyScope>
          )}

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

      {picking && (choice.prev || choice.next) && (
        <nav aria-label={t("summary.units_nav")} className="grid grid-cols-2 gap-2">
          {choice.prev && <StepLink subjectId={subjectId} item={choice.prev} dir="prev" t={t} />}
          {choice.next && <StepLink subjectId={subjectId} item={choice.next} dir="next" t={t} />}
        </nav>
      )}
    </article>
  );
}

/**
 * 고르기 줄 한 칸. 요약 없는 단원은 누를 수 없는 흐린 칸. 칸이 수십 개라 미리 읽기(prefetch)는 끈다.
 * .badge 는 inline-flex 라 칸 자체에는 말줄임이 안 먹는다 → 글자를 블록 span(truncate)으로 감싼다. 손가락 칸 높이를 위해 py-2
 */
function PickChip({ subjectId, item, current }: { subjectId: string; item: SummaryPickItem; current: boolean }) {
  const base = "badge max-w-48 shrink-0 border px-3 py-2 text-sm font-medium";
  const label = <span className="min-w-0 truncate">{item.label}</span>;
  if (!item.enabled) {
    return (
      <span aria-disabled="true" className={`${base} cursor-not-allowed border-border bg-card text-muted opacity-50`}>
        {label}
      </span>
    );
  }
  return (
    <Link
      href={summaryUnitPath(subjectId, item.id)}
      prefetch={false}
      aria-current={current ? "page" : undefined}
      className={`${base} ${current ? "border-accent bg-accent-soft text-accent" : "border-border bg-card hover:border-accent"}`}
    >
      {label}
    </Link>
  );
}

/**
 * 아래 이전·다음 단원 (요약 있는 단원끼리). 다음은 늘 오른쪽 칸.
 * 미리 읽기는 다음 단원만: 앞으로 읽어 가는 쪽만 빠르게 하고, 이전 단원은 요청마다 붙는 로그인 확인 왕복을 아끼려고 끈다
 */
function StepLink({ subjectId, item, dir, t }: { subjectId: string; item: SummaryPickItem; dir: "prev" | "next"; t: T }) {
  return (
    <Link
      href={summaryUnitPath(subjectId, item.id)}
      prefetch={dir === "next" ? undefined : false}
      className={`card flex min-w-0 flex-col gap-0.5 py-2.5 hover:border-accent ${dir === "next" ? "col-start-2 items-end text-right" : "items-start"}`}
    >
      <span className="text-xs text-muted">{dir === "prev" ? `‹ ${t("common.prev")}` : `${t("common.next")} ›`}</span>
      <span className="w-full truncate text-sm font-semibold">{item.label}</span>
    </Link>
  );
}

function SectionCard({ section, t }: { section: SummarySection; t: T }) {
  return (
    <section id={section.anchor} className={`card scroll-mt-32 ${hasStar(section) ? "" : HIDE_WHEN_STAR_ONLY}`} aria-labelledby={`${section.anchor}-h`}>
      <h2 id={`${section.anchor}-h`} className="min-w-0 break-anywhere text-lg font-bold">
        {section.path.length > 1 && <span className="font-medium text-muted">{section.path.slice(0, -1).join(" › ")} › </span>}
        {section.path[section.path.length - 1] ?? "—"}
      </h2>
      {section.keywords.length > 0 && (
        <ul className="mt-3 flex flex-col divide-y divide-border">
          {section.keywords.map((k, i) => (
            <KeywordItem key={`${i}-${k.term}`} k={k} t={t} />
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

function KeywordItem({ k, t }: { k: SummaryKeyword; t: T }) {
  return (
    <li className={`flex flex-col gap-1 py-2.5 ${k.star ? "" : HIDE_WHEN_STAR_ONLY}`}>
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
