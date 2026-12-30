import Link from "next/link";
import type { ReactNode } from "react";
import { getT } from "@/shared/i18n/server";
import type { MsgKey } from "@/shared/i18n/messages";
import type { LearningMode, ModeCategory, ModeSubject } from "../../domain/category";
import { categoryParam, type ModeStep } from "../../domain/mode-step";
import { categoryHref, modeHref, subjectAddress, subjectHref } from "../../domain/address";

type Step = Extract<ModeStep, { kind: "empty" | "categories" | "subjects" }>;
type T = Awaited<ReturnType<typeof getT>>;

const MODE_TITLE: Record<LearningMode, MsgKey> = {
  roadmap: "learn.mode.roadmap",
  summary: "learn.mode.summary",
  practice: "learn.mode.practice",
  exam: "learn.mode.exam",
};
const MODE_COUNT: Record<LearningMode, MsgKey> = {
  roadmap: "learn.count.roadmap",
  summary: "learn.count.summary",
  practice: "learn.count.practice",
  exam: "learn.count.exam",
};
/** 대분류 카드에 미리 보이는 과목 이름 수 */
const PREVIEW = 3;

const categoryName = (c: ModeCategory, t: T) => c.name ?? t("learn.other");

/**
 * 모드별 목록 (/learn/[mode]): 대분류 카드 또는 한 대분류의 과목 카드. 가로 2개, 폰에서는 1개.
 * 받은 목록은 이미 RLS·게스트 함수가 거른 것이다. 여기서는 그리기만 한다.
 */
export async function ModeList({
  mode,
  step,
  hideSlot,
  hideToggle,
}: {
  mode: LearningMode;
  step: Step;
  /** 숨기기 모드일 때 카드 귀퉁이의 "숨기기" 자리 (개인 숨기기, D-053 — 부른 쪽이 정한다. 게스트는 넘기지 않는다) */
  hideSlot?: (kind: "category" | "subject", id: string, name: string) => ReactNode;
  /** "고르세요" 줄 오른쪽의 숨기기 모드 켜고 끄기 (2026-12-26 결정: 카드마다 버튼을 두지 않는다) */
  hideToggle?: ReactNode;
}) {
  const t = await getT();
  const back =
    step.kind === "subjects" && !step.skippedCategories ? { href: modeHref(mode), label: t("learn.back_categories") } : { href: "/", label: t("learn.back_home") };
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link href={back.href} className="self-start text-sm text-muted hover:text-accent">
          <span aria-hidden="true">‹</span> {back.label}
        </Link>
        <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">
          {t(MODE_TITLE[mode])}
          {step.kind === "subjects" && <span className="text-muted"> · {categoryName(step.category, t)}</span>}
        </h1>
      </div>
      {step.kind === "empty" && (
        <div className="card text-center">
          <p className="font-semibold">{t("learn.coming_soon")}</p>
          <p className="mt-1 text-sm text-muted">{t("learn.coming_soon_desc")}</p>
        </div>
      )}
      {step.kind === "categories" && (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 text-sm text-muted">{t("learn.pick_category")}</p>
            {hideToggle}
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {step.categories.map((c) => (
              <li key={categoryParam(c)} className="relative min-w-0">
                <CategoryCard mode={mode} category={c} t={t} roomForHide={!!hideSlot && !!c.id} />
                {hideSlot && c.id && <div className="absolute bottom-3 right-3">{hideSlot("category", c.id, categoryName(c, t))}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
      {step.kind === "subjects" && (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 text-sm text-muted">{t("learn.pick_subject")}</p>
            {hideToggle}
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {step.category.subjects.map((s) => (
              <li key={s.id} className="relative min-w-0">
                <SubjectCard mode={mode} category={step.category} subject={s} t={t} roomForHide={!!hideSlot} />
                {hideSlot && <div className="absolute bottom-3 right-3">{hideSlot("subject", s.id, s.label)}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function CategoryCard({ mode, category, t, roomForHide }: { mode: LearningMode; category: ModeCategory; t: T; roomForHide: boolean }) {
  const names = category.subjects.map((s) => s.label);
  const preview = names.slice(0, PREVIEW).join(" · ") + (names.length > PREVIEW ? " …" : "");
  return (
    <Link href={categoryHref(mode, category)} className={`card flex h-full flex-col gap-1 hover:border-accent ${roomForHide ? "pb-16" : ""}`}>
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-keep break-anywhere text-lg font-semibold">{categoryName(category, t)}</span>
        <span className="badge shrink-0 bg-accent-soft text-accent">{t("learn.subject_count", { n: names.length })}</span>
      </span>
      <span className="line-clamp-2 break-anywhere text-sm text-muted">{preview}</span>
    </Link>
  );
}

function SubjectCard({ mode, category, subject, t, roomForHide }: { mode: LearningMode; category: ModeCategory; subject: ModeSubject; t: T; roomForHide: boolean }) {
  const badge =
    subject.visibility === "personal"
      ? { text: t("learn.personal"), cls: "bg-accent-soft text-accent" }
      : subject.visibility === "restricted"
        ? { text: t("learn.restricted"), cls: "bg-warn-soft text-warn" }
        : null;
  return (
    <Link
      href={subjectHref(mode, subjectAddress({ ...subject, categoryId: category.id }, category.slug))}
      // 과목 화면 틀(loading)이 제목으로 쓴다 (2026-12-26 결정, app/_ui/ShellTitle)
      data-shell-title={subject.label}
      className={`card flex h-full flex-col gap-1 hover:border-accent ${roomForHide ? "pb-16" : ""}`}
    >
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-keep break-anywhere text-lg font-semibold">{subject.label}</span>
        {badge && <span className={`badge shrink-0 ${badge.cls}`}>{badge.text}</span>}
      </span>
      {subject.label !== subject.name && <span className="break-keep break-anywhere text-sm text-muted">{subject.name}</span>}
      <span className="text-sm text-muted">{t(MODE_COUNT[mode], { n: subject.contentCount })}</span>
    </Link>
  );
}
