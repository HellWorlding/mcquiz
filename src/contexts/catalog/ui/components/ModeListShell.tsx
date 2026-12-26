"use client";
import { useParams, useSearchParams } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import type { MsgKey } from "@/shared/i18n/messages";
import { isLearningMode } from "../../domain/category";
import { shellStep, type ShellOverview } from "../../domain/shell";

/**
 * 모드 목록(/learn/[mode]) 틀: 공개 대분류·과목 이름으로 진짜 화면과 같은 모양을 먼저 그린다 (2026-12-26 결정).
 * loading 은 주소 값을 받지 못하므로 모드·cat 은 주소에서 읽는다. 개수·제한 과목·숨김은 진짜 화면이 그린다(개수 자리는 반짝이는 막대).
 * 누를 수 없다 — 틀이 떠 있는 시간은 짧고, 진짜 화면은 단계 건너뛰기·숨김을 다시 판단한다.
 * 제목은 h1 이 아니라 같은 모양의 div 다: 제목·링크 역할은 진짜 화면만 갖는다(화면 읽기·자동 테스트가 틀을 진짜로 착각하지 않게).
 */
export function ModeListShell({ shell }: { shell: ShellOverview | null }) {
  const t = useT();
  const params = useParams<{ mode?: string }>();
  const cat = useSearchParams()?.get("cat");
  const mode = params?.mode ?? "";
  const step = shellStep(shell, mode, cat);
  const title = isLearningMode(mode) ? t(`learn.mode.${mode}` as MsgKey) : null;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <span className="self-start text-sm text-muted">
          <span aria-hidden="true">‹</span> {t(step.kind === "subjects" && cat ? "learn.back_categories" : "learn.back_home")}
        </span>
        {title ? (
          <div className="min-w-0 break-keep break-anywhere text-2xl font-bold">
            {title}
            {step.kind === "subjects" && <span className="text-muted"> · {step.category.name ?? t("learn.other")}</span>}
          </div>
        ) : (
          <div className="skeleton h-8 w-40 rounded-lg" />
        )}
      </div>
      {step.kind === "unknown" ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="card flex h-24 flex-col gap-2">
              <div className="skeleton h-5 w-1/2 rounded" />
              <div className="skeleton h-4 w-3/4 rounded" />
            </li>
          ))}
        </ul>
      ) : (
        <>
          <p className="min-w-0 text-sm text-muted">{t(step.kind === "categories" ? "learn.pick_category" : "learn.pick_subject")}</p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {step.kind === "categories"
              ? step.categories.map((c) => (
                  <li key={c.param} className="card flex h-full min-w-0 flex-col gap-1">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0 break-keep break-anywhere text-lg font-semibold">{c.name ?? t("learn.other")}</span>
                      <span className="skeleton h-5 w-12 shrink-0 rounded-full" />
                    </span>
                    <span className="line-clamp-2 break-anywhere text-sm text-muted">
                      {c.subjects
                        .slice(0, 3)
                        .map((s) => s.label)
                        .join(" · ") + (c.subjects.length > 3 ? " …" : "")}
                    </span>
                  </li>
                ))
              : step.category.subjects.map((s, i) => (
                  <li key={`${s.label}-${i}`} className="card flex h-full min-w-0 flex-col gap-1">
                    <span className="min-w-0 break-keep break-anywhere text-lg font-semibold">{s.label}</span>
                    {s.label !== s.name && <span className="break-keep break-anywhere text-sm text-muted">{s.name}</span>}
                    <span className="skeleton mt-1 h-4 w-20 rounded" />
                  </li>
                ))}
          </ul>
        </>
      )}
    </section>
  );
}
