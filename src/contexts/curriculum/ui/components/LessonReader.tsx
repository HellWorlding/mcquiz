"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Markdown } from "@/shared/ui/Markdown";
import { Medal } from "@/shared/ui/Medal";
import { useT } from "@/shared/i18n/client";
import { ChatDock, type ChatDockDialogue } from "@/contexts/knowledge/ui";
import { progressErrorKey } from "@/contexts/learning";
import { clampPage, isEditingTarget } from "../../domain/lesson-reader";
import { replaceImages } from "../../domain/lesson-markdown";
import { extractImageRefs } from "../../domain/lesson-images";

/** 읽은 쪽 기록 액션(서버 액션을 페이지가 넘긴다). 수료 여부는 DB 가 판정한 값만 받는다 */
export type RecordPage = (input: { lessonId: string; page: number; pageCount: number }) => Promise<{ ok: true; data: { completedAt: string | null } | null } | { ok: false; error: string }>;

/** 그림 서명 주소 액션(서버 액션을 페이지가 넘긴다). urls 는 mcq-image 경로 → 서명 URL(10분) */
export type LoadPageImages = (input: { lessonId: string; page: number }) => Promise<{ ok: true; data: { urls: Record<string, string> } } | { ok: false; error: string }>;

/** 서명 주소는 10분 유효 — 8분 지나면 다시 받는다 */
const URL_FRESH_MS = 8 * 60 * 1000;

/**
 * 레슨 책 보기: 본문을 쪽 단위(`## ` 제목마다, `<!-- page -->`)로 한 쪽씩 보여 주고 ‹ › 로 넘긴다(키보드 ←/→).
 * 쪽을 볼 때마다 읽은 쪽을 기록한다(수료 판정은 DB). 개념 확인 문항이 있으면 "개념 확인" 탭에 풀이 화면(checkPanel, 학습 컨텍스트가 만든 것)을 둔다.
 * 본문은 받은 그대로(그림은 이미 자리 표시로 바뀜) 안전한 마크다운 렌더러로만 그린다.
 */
export function LessonReader({
  lessonId,
  subjectId,
  subjectName,
  title,
  pages,
  pageCount,
  startPage,
  initialDone,
  isDraft,
  backHref,
  next,
  checkCount,
  checkPanel,
  recordPage,
  loadImages,
}: {
  lessonId: string;
  subjectId: string;
  subjectName: string;
  title: string;
  pages: string[];
  pageCount: number;
  startPage: number;
  initialDone: boolean;
  isDraft: boolean;
  backHref: string;
  next: { href: string; title: string } | null;
  checkCount: number;
  checkPanel: ReactNode;
  recordPage: RecordPage;
  loadImages: LoadPageImages;
}) {
  const t = useT();
  const [page, setPage] = useState(clampPage(startPage, pageCount));
  const [stage, setStage] = useState<"read" | "check">("read");
  const [done, setDone] = useState(initialDone);
  const [notice, setNotice] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const dialogue: ChatDockDialogue = { lessonId };
  const recorded = useRef<number | null>(null);
  // 쪽별 그림 서명 주소 캐시. 그림이 있는 쪽만 서버에 묻고, 못 받으면 자리 표시로 둔다
  const [signed, setSigned] = useState<Record<number, { at: number; urls: Record<string, string> }>>({});
  const asked = useRef<Record<number, number>>({});
  const top = useRef<HTMLDivElement>(null);

  // 쪽을 볼 때마다 기록 (같은 쪽을 연달아 두 번 기록하지 않는다)
  useEffect(() => {
    if (recorded.current === page) return;
    recorded.current = page;
    recordPage({ lessonId, page, pageCount })
      .then((r) => {
        if (r.ok) {
          setNotice(null);
          if (r.data?.completedAt) setDone(true);
        } else setNotice(t(progressErrorKey(r.error)));
      })
      .catch(() => setNotice(t("lesson.error.generic")));
  }, [page, lessonId, pageCount, recordPage, t]);

  useEffect(() => {
    if (stage !== "read" || extractImageRefs(pages[page - 1] ?? "").paths.length === 0) return;
    if (Date.now() - (asked.current[page] ?? 0) < URL_FRESH_MS) return;
    asked.current[page] = Date.now();
    loadImages({ lessonId, page })
      .then((r) => {
        if (r.ok) setSigned((s) => ({ ...s, [page]: { at: Date.now(), urls: r.data.urls } }));
        else asked.current[page] = 0;
      })
      .catch(() => {
        asked.current[page] = 0;
      });
  }, [stage, page, pages, lessonId, loadImages]);

  const go = useCallback(
    (n: number) => {
      const to = clampPage(n, pageCount);
      if (to === page) return;
      setPage(to);
      top.current?.scrollIntoView({ block: "start" });
    },
    [page, pageCount],
  );

  useEffect(() => {
    if (stage !== "read") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isEditingTarget(e.target)) return;
      if (e.key === "ArrowLeft") go(page - 1);
      else if (e.key === "ArrowRight") go(page + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage, page, go]);

  // 레슨 그림은 서명 URL 맵에 든 주소만 그린다 (replaceImages 가 놓친 문법이 있어도 렌더러가 한 번 더 막는다)
  const allowSigned = useCallback((src: string) => (Object.values(signed[page]?.urls ?? {}).includes(src) ? src : null), [signed, page]);
  const atLast = page >= pageCount;
  return (
    <div ref={top} className="flex scroll-mt-4 flex-col gap-4 pb-20">
      <div className="flex flex-col gap-1">
        <Link href={backHref} className="w-fit text-sm text-accent">
          {t("lesson.back")}
        </Link>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="[overflow-wrap:anywhere]">{subjectName}</span>
          {isDraft && <span className="badge bg-warn-soft text-warn">{t("roadmap.draft")}</span>}
          {done && (
            <span className="badge inline-flex items-center gap-1 bg-warn-soft text-warn">
              <span className="size-4">
                <Medal />
              </span>
              {t("lesson.done_badge")}
            </span>
          )}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        {checkCount > 0 ? (
          <div role="tablist" aria-label={t("lesson.tabs_label")} className="flex gap-2">
            {(["read", "check"] as const).map((s) => (
              <button key={s} type="button" role="tab" aria-selected={stage === s} className={stage === s ? "btn-primary btn-sm" : "btn-secondary btn-sm"} onClick={() => setStage(s)}>
                {t(s === "read" ? "lesson.tab_read" : "lesson.tab_check")}
                {s === "check" && ` ${checkCount}`}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <button type="button" className="btn-secondary btn-sm" onClick={() => setChatOpen(true)}>
          {t("lesson.dialogue")}
        </button>
      </div>

      {notice && (
        <p role="alert" className="text-sm text-bad">
          {notice}
        </p>
      )}

      {stage === "read" ? (
        <>
          <article className="card">
            <Markdown imageSrc={allowSigned} text={replaceImages(pages[page - 1] ?? "", (alt) => (alt ? t("lesson.image", { alt }) : t("lesson.image_plain")), signed[page]?.urls)} className="text-lg leading-relaxed [overflow-wrap:anywhere]" />
          </article>
          <nav aria-label={t("lesson.pages_label")} className="flex items-center justify-between gap-2">
            <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => go(page - 1)}>
              {t("lesson.prev")}
            </button>
            <span className="text-sm font-semibold text-muted">{t("lesson.page_of", { page, total: pageCount })}</span>
            {atLast && checkCount > 0 ? (
              <button type="button" className="btn-primary" onClick={() => setStage("check")}>
                {t("lesson.start_check")}
              </button>
            ) : (
              <button type="button" className="btn-secondary" disabled={atLast} onClick={() => go(page + 1)}>
                {t("lesson.next")}
              </button>
            )}
          </nav>
          {atLast && checkCount === 0 && (
            <div className="flex flex-col gap-2">
              {next && (
                <Link href={next.href} className={`${done ? "btn-primary" : "btn-secondary"} w-full py-3 text-lg`}>
                  <span className="shrink-0">{t("lesson.next_lesson")}</span>
                  <span className="min-w-0 truncate text-sm font-normal">{next.title}</span>
                </Link>
              )}
              <Link href={backHref} className={`${done && !next ? "btn-primary" : "btn-secondary"} w-full py-3 text-lg`}>
                {t("lesson.to_roadmap")}
              </Link>
            </div>
          )}
        </>
      ) : (
        checkPanel
      )}

      <ChatDock subjectId={subjectId} subjectName={subjectName} question={null} revealed={false} open={chatOpen} onOpenChange={setChatOpen} dialogue={dialogue} />
    </div>
  );
}
