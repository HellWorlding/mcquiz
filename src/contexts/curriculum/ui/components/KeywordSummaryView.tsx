import Link from "next/link";
import { getT } from "@/shared/i18n/server";
import type { SummaryKeyword, SummarySection } from "../../domain/summary";
import type { SummaryMapPage, SummaryMapPageStop, SummaryUnitPage } from "../../application/summaries";
import { StarOnlyScope } from "./SummaryIslands";
import { ZigzagMap, type ZigzagStop } from "./ZigzagMap";

type T = Awaited<ReturnType<typeof getT>>;

/** ★만 보기를 켜면 숨길 칸 (StarOnlyScope 가 감싼 영역에 켜는 data-star-only) */
const HIDE_WHEN_STAR_ONLY = "group-data-[star-only]/star:hidden";
const hasStar = (s: SummarySection) => s.keywords.some((k) => k.star);

/**
 * 키워드 요약 목차 (/learn/summary/<대분류>/<과목>): 로드맵 지도처럼 단원 칸이 지그재그로 놓인다 (2026-12-26 결정 "로드맵처럼").
 * 요약 있는 단원은 누르면 그 강 화면으로, 없는 단원은 흐린 칸. 과목 결론은 위, 과목 마무리는 아래.
 * 키워드 본문은 그리지 않는다 — 과목 단위 요약 중 단원을 찾지 못한 칸만 예외로 지도 아래에 둔다(다른 곳에서 볼 수 없으므로).
 */
export async function KeywordSummaryMap({ unitHref, subjectName, page }: { /** 강 화면 주소 (page 가 단원 칸으로 만든다, 주소 2/4). 만들 수 없으면 null — 그 칸은 누를 수 없다 */ unitHref: (unitId: string) => string | null; subjectName: string; page: SummaryMapPage }) {
  const t = await getT();
  const hasMap = page.stops.some((s) => s.enabled);
  const empty = !hasMap && !page.conclusion && !page.wrapUp && page.extras.length === 0;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        {/* 뒤로 링크는 두지 않는다: 과목이 하나면 /learn/summary 가 다시 이 화면으로 넘긴다(로드맵 지도와 같게) */}
        <p className="text-sm text-muted">{t("learn.mode.summary")}</p>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{subjectName}</h1>
        {page.hasDraft && <p className="text-xs text-muted">{t("summary.draft")}</p>}
      </div>

      {empty && <p className="card text-center text-muted">{t("summary.empty")}</p>}

      {page.conclusion && (
        <section className="card border-accent/40 bg-accent-soft/30" aria-labelledby="summary-conclusion">
          <h2 id="summary-conclusion" className="text-sm font-semibold text-accent">
            {t("summary.conclusion")}
          </h2>
          <p className="mt-1 whitespace-pre-line break-anywhere text-lg font-semibold leading-relaxed">{page.conclusion}</p>
        </section>
      )}

      {hasMap && <ZigzagMap label={t("summary.map_label")} stops={page.stops.map((s, i) => mapStop(unitHref, s, i, t))} />}

      {page.extras.map((s) => (
        <SectionCard key={s.anchor} section={s} t={t} />
      ))}

      {page.wrapUp && (
        <section className="card" aria-labelledby="summary-wrap-up">
          <h2 id="summary-wrap-up" className="text-sm font-semibold text-muted">
            {t("summary.wrap_up")}
          </h2>
          <p className="mt-1 whitespace-pre-line break-anywhere leading-relaxed">{page.wrapUp}</p>
        </section>
      )}
    </section>
  );
}

/**
 * 목차 지도 칸: 요약 있는 단원 = 파란 칸(초안뿐이면 점선 + "초안"), 없는 단원 = 흐린 칸(링크 없음).
 * 요약 있는 칸은 이름표 아래 "키워드 n · ★ m" (2026-12-26 결정). 흐린 칸은 수 없음
 */
function mapStop(unitHref: (unitId: string) => string | null, s: SummaryMapPageStop, i: number, t: T): ZigzagStop {
  const state = !s.enabled ? ` (${t("summary.no_summary")})` : s.draft ? ` (${t("roadmap.draft")})` : "";
  const meta = s.enabled && s.counts ? t("summary.unit_counts", { n: s.counts.keywords, star: s.counts.starred }) : undefined;
  return {
    key: s.id,
    title: s.label,
    label: null,
    href: s.enabled ? unitHref(s.id) : null,
    tone: !s.enabled ? "off" : s.draft ? "draft" : "open",
    ariaLabel: `${i + 1}. ${s.label}${state}${meta ? `, ${meta}` : ""}`,
    meta,
    badge: s.enabled && s.draft ? <span className="badge mr-1 bg-warn-soft text-warn">{t("roadmap.draft")}</span> : undefined,
  };
}

/**
 * 키워드 요약 강 화면 (/learn/summary/<대분류>/<과목>/<단원 칸…>): 한 단원의 키워드(★)·원문 펼치기·마무리. 레슨 화면처럼 위에 "‹ 목차",
 * 끝에 "다음 강 ›"(파란 큰 버튼, 다음 요약 있는 단원)과 "목차로 돌아가기"(테두리 버튼, 다음 강이 없으면 파란 버튼).
 * 서버 컴포넌트 — ★만 보기만 작은 클라이언트 섬(StarOnlyScope). 본문은 마크다운이 아니라 글자 그대로 그린다.
 */
export async function KeywordSummaryUnit({ base, unitHref, subjectName, page }: { /** 목차(과목) 주소 */ base: string; unitHref: (unitId: string) => string; subjectName: string; page: SummaryUnitPage }) {
  const t = await getT();
  const back = base;
  const parents = page.unit.path.slice(0, -1);
  return (
    <article className="flex flex-col gap-4 pb-20">
      <div id="summary-top" className="flex scroll-mt-4 flex-col gap-1">
        <Link href={back} className="w-fit text-sm text-accent">
          {t("summary.back")}
        </Link>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{page.unit.label}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="[overflow-wrap:anywhere]">{[subjectName, ...parents].join(" › ")}</span>
          {page.hasDraft && <span className="badge bg-warn-soft text-warn">{t("roadmap.draft")}</span>}
        </p>
      </div>

      {page.sections.length === 0 ? (
        <p className="card text-center text-muted">{t("summary.empty")}</p>
      ) : (
        <StarOnlyScope>
          {!page.sections.some(hasStar) && <p className="card hidden text-center text-muted group-data-[star-only]/star:block">{t("summary.star_empty")}</p>}
          {page.sections.map((s) => (
            // 칸은 보통 하나(이 단원) — 제목은 위 h1 과 같으므로 칸 제목은 칸이 둘 이상일 때만
            <SectionCard key={s.anchor} section={s} t={t} heading={page.sections.length > 1} />
          ))}
        </StarOnlyScope>
      )}

      <div className="flex flex-col gap-2">
        {page.next && (
          <Link href={unitHref(page.next.id)} className="btn-primary w-full py-3 text-lg">
            <span className="shrink-0">{t("summary.next_unit")}</span>
            <span className="min-w-0 truncate text-sm font-normal">{page.next.label}</span>
          </Link>
        )}
        <Link href={back} className={`${page.next ? "btn-secondary" : "btn-primary"} w-full py-3 text-lg`}>
          {t("summary.to_map")}
        </Link>
      </div>
    </article>
  );
}

function SectionCard({ section, t, heading = true }: { section: SummarySection; t: T; heading?: boolean }) {
  return (
    <section id={section.anchor} className={`card scroll-mt-32 ${hasStar(section) ? "" : HIDE_WHEN_STAR_ONLY}`} aria-labelledby={heading ? `${section.anchor}-h` : undefined}>
      {heading && (
        <h2 id={`${section.anchor}-h`} className="min-w-0 break-anywhere text-lg font-bold">
          {section.path.length > 1 && <span className="font-medium text-muted">{section.path.slice(0, -1).join(" › ")} › </span>}
          {section.path[section.path.length - 1] ?? "—"}
        </h2>
      )}
      {section.keywords.length > 0 && (
        <ul className={`flex flex-col divide-y divide-border ${heading ? "mt-3" : ""}`}>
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
