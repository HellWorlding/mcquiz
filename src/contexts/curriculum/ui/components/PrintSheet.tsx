import Link from "next/link";
import { Markdown } from "@/shared/ui/Markdown";
import { getT } from "@/shared/i18n/server";
import { replaceImages } from "../../domain/lesson-markdown";
import type { LessonPrintView } from "../../application/print";
import type { SummaryView } from "../../domain/summary";
import { PrintButton } from "./PrintButton";

/** 화면 위에서만 보이는 줄: 돌아가기·인쇄 단추·안내 (인쇄물에는 나오지 않는다) */
async function Toolbar({ backHref }: { backHref: string }) {
  const t = await getT();
  return (
    <div className="flex flex-col gap-2 print:hidden">
      <div className="flex items-center justify-between gap-2">
        <Link href={backHref} className="text-sm text-accent">
          {t("print.back")}
        </Link>
        <PrintButton />
      </div>
      <p className="text-sm text-muted">{t("print.hint")}</p>
    </div>
  );
}

/**
 * 레슨 인쇄 (/learn/roadmap/<대분류>/<과목>/print): 과목의 레슨 전체를 단원 순서로 이어 붙이고, 레슨마다 새 종이에서 시작한다.
 * 본문은 조각 15 와 같은 렌더 계약 — replaceImages 를 거치고, 그림은 서명 URL 맵에 있는 주소만 그린다(원시 HTML·외부·data: 그림은 글자 자리 표시)
 */
export async function LessonPrintSheet({ subjectName, view, backHref }: { subjectName: string; view: LessonPrintView; backHref: string }) {
  const t = await getT();
  const allowed = new Set(Object.values(view.urls));
  const allowSigned = (src: string) => (allowed.has(src) ? src : null);
  const placeholder = (alt: string) => (alt ? t("lesson.image", { alt }) : t("lesson.image_plain"));
  return (
    <div className="flex flex-col gap-6">
      <Toolbar backHref={backHref} />
      <header className="flex flex-col gap-1">
        <p className="text-sm text-muted">{t("print.lessons_heading")}</p>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{subjectName}</h1>
        {view.hasDraft && <span className="badge self-start bg-warn-soft text-warn print:hidden">{t("roadmap.draft_hint")}</span>}
      </header>
      {view.lessons.length === 0 && <p className="card text-center text-muted">{t("roadmap.empty")}</p>}
      {view.lessons.map((l, i) => (
        <article key={l.id} className={`flex flex-col gap-3 ${i > 0 ? "print:break-before-page" : ""}`}>
          <div className="flex flex-col gap-1">
            {(l.unitPath.length > 0 || l.trackName) && (
              <p className="break-anywhere text-sm text-muted">{[l.trackName, l.unitPath.join(" › ")].filter(Boolean).join(" · ")}</p>
            )}
            <h2 className="min-w-0 break-keep break-anywhere text-xl font-bold">
              {l.title}
              {l.status === "draft" && <span className="badge ml-2 bg-warn-soft align-middle text-warn">{t("roadmap.draft")}</span>}
            </h2>
          </div>
          {l.pages.map((page, n) => (
            <Markdown key={n} imageSrc={allowSigned} text={replaceImages(page, placeholder, view.urls)} className="text-base leading-relaxed [overflow-wrap:anywhere]" />
          ))}
        </article>
      ))}
    </div>
  );
}

/** 키워드 요약 인쇄 (/learn/summary/<대분류>/<과목>/print): 결론 → 단원별 키워드(★)와 원문 → 마무리. 원문은 접지 않고 펼쳐서 낸다. 본문은 마크다운이 아니라 글자 그대로 */
export async function SummaryPrintSheet({ subjectName, view, backHref }: { subjectName: string; view: SummaryView; backHref: string }) {
  const t = await getT();
  const empty = !view.conclusion && !view.wrapUp && view.sections.length === 0;
  return (
    <div className="flex flex-col gap-4">
      <Toolbar backHref={backHref} />
      <header className="flex flex-col gap-1">
        <p className="text-sm text-muted">{t("print.summary_heading")}</p>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{subjectName}</h1>
        {view.hasDraft && <span className="badge self-start bg-warn-soft text-warn">{t("summary.draft")}</span>}
      </header>
      {empty && <p className="card text-center text-muted">{t("summary.empty")}</p>}
      {view.conclusion && (
        <section className="card">
          <h2 className="text-sm font-semibold text-accent">{t("summary.conclusion")}</h2>
          <p className="mt-1 whitespace-pre-line break-anywhere text-lg font-semibold leading-relaxed">{view.conclusion}</p>
        </section>
      )}
      {view.sections.map((s) => (
        <section key={s.anchor} className="card">
          <h2 className="min-w-0 break-anywhere text-lg font-bold">
            {s.path.length > 1 && <span className="font-medium text-muted">{s.path.slice(0, -1).join(" › ")} › </span>}
            {s.path[s.path.length - 1] ?? "—"}
          </h2>
          {s.keywords.length > 0 && (
            <ul className="mt-2 flex flex-col divide-y divide-border">
              {s.keywords.map((k, i) => (
                <li key={`${i}-${k.term}`} className="flex flex-col gap-1 py-2">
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
                  {k.source && <p className="whitespace-pre-line break-anywhere border-l-2 border-border pl-3 text-sm text-muted">{k.source}</p>}
                </li>
              ))}
            </ul>
          )}
          {s.wrapUp && (
            <p className="mt-2 whitespace-pre-line break-anywhere text-sm leading-relaxed">
              <span className="font-semibold text-muted">{t("summary.wrap_up")} · </span>
              {s.wrapUp}
            </p>
          )}
        </section>
      ))}
      {view.wrapUp && (
        <section className="card">
          <h2 className="text-sm font-semibold text-muted">{t("summary.wrap_up")}</h2>
          <p className="mt-1 whitespace-pre-line break-anywhere leading-relaxed">{view.wrapUp}</p>
        </section>
      )}
    </div>
  );
}
