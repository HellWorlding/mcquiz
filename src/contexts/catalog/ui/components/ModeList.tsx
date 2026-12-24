import Link from "next/link";
import type { ReactNode } from "react";
import { getT } from "@/shared/i18n/server";
import type { MsgKey } from "@/shared/i18n/messages";
import type { LearningMode, ModeCategory, ModeSubject } from "../../domain/category";
import { categoryParam, type ModeStep } from "../../domain/mode-step";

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
export async function ModeList({ mode, step, hideSlot }: { mode: LearningMode; step: Step; /** 카드 아래 "숨기기" 자리 (개인 숨기기, D-053 — 부른 쪽이 정한다. 게스트는 넘기지 않는다) */ hideSlot?: (kind: "category" | "subject", id: string, name: string) => ReactNode }) {
  const t = await getT();
  const back =
    step.kind === "subjects" && !step.skippedCategories ? { href: `/learn/${mode}`, label: t("learn.back_categories") } : { href: "/", label: t("learn.back_home") };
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
          <p className="text-sm text-muted">{t("learn.pick_category")}</p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {step.categories.map((c) => (
              <li key={categoryParam(c)} className="flex min-w-0 flex-col gap-1">
                <CategoryCard mode={mode} category={c} t={t} />
                {hideSlot && c.id && <div className="self-end">{hideSlot("category", c.id, categoryName(c, t))}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
      {step.kind === "subjects" && (
        <>
          <p className="text-sm text-muted">{t("learn.pick_subject")}</p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {step.category.subjects.map((s) => (
              <li key={s.id} className="flex min-w-0 flex-col gap-1">
                <SubjectCard mode={mode} subject={s} t={t} />
                {hideSlot && <div className="self-end">{hideSlot("subject", s.id, s.label)}</div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function CategoryCard({ mode, category, t }: { mode: LearningMode; category: ModeCategory; t: T }) {
  const names = category.subjects.map((s) => s.label);
  const preview = names.slice(0, PREVIEW).join(" · ") + (names.length > PREVIEW ? " …" : "");
  return (
    <Link href={`/learn/${mode}?cat=${encodeURIComponent(categoryParam(category))}`} className="card flex h-full flex-col gap-1 hover:border-accent">
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-keep break-anywhere text-lg font-semibold">{categoryName(category, t)}</span>
        <span className="badge shrink-0 bg-accent-soft text-accent">{t("learn.subject_count", { n: names.length })}</span>
      </span>
      <span className="line-clamp-2 break-anywhere text-sm text-muted">{preview}</span>
    </Link>
  );
}

function SubjectCard({ mode, subject, t }: { mode: LearningMode; subject: ModeSubject; t: T }) {
  const badge =
    subject.visibility === "personal"
      ? { text: t("learn.personal"), cls: "bg-accent-soft text-accent" }
      : subject.visibility === "restricted"
        ? { text: t("learn.restricted"), cls: "bg-warn-soft text-warn" }
        : null;
  return (
    <Link href={`/learn/${mode}/${subject.id}`} className="card flex h-full flex-col gap-1 hover:border-accent">
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-keep break-anywhere text-lg font-semibold">{subject.label}</span>
        {badge && <span className={`badge shrink-0 ${badge.cls}`}>{badge.text}</span>}
      </span>
      {subject.label !== subject.name && <span className="break-keep break-anywhere text-sm text-muted">{subject.name}</span>}
      <span className="text-sm text-muted">{t(MODE_COUNT[mode], { n: subject.contentCount })}</span>
    </Link>
  );
}
