import Link from "next/link";
import { getT } from "@/shared/i18n/server";
import type { LearningMode } from "@/contexts/catalog";
import { buildCrumbs, type Crumb, type CrumbInput } from "./crumb-path";

/** 과목·단원·레슨 화면의 경로 한 줄. 이름은 화면이 이미 읽은 값만 받는다(경로 때문에 새로 읽지 않는다) */
export async function SubjectCrumbs({ mode, ...input }: { mode: LearningMode } & Omit<CrumbInput, "otherName">) {
  const t = await getT();
  return <Crumbs items={buildCrumbs(mode, { ...input, otherName: t("learn.other") })} />;
}

/**
 * 경로 표시 한 줄 (주소 3/4). 줄바꿈하지 않는다: 넘치면 앞 칸들이 먼저 줄어 말줄임(…)이 되고 마지막 칸(지금 화면)이 가장 오래 남는다.
 * 앞 칸은 링크 폭 44px 아래로 줄지 않는다(누를 자리). 그래도 넘치면 이 줄 안에서만 잘린다 — 페이지에 가로 스크롤을 만들지 않는다.
 * 줄이 넘침을 자르므로 키보드 포커스 테두리는 링크 안쪽에 그린다.
 */
export async function Crumbs({ items }: { items: Crumb[] }) {
  if (items.length === 0) return null;
  const t = await getT();
  return (
    <nav aria-label={t("crumbs.label")} className="-mt-2 mb-1 print:hidden">
      <ol className="flex min-w-0 items-center overflow-hidden whitespace-nowrap text-sm text-muted">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={i} className={`flex items-center ${last ? "min-w-0 shrink-[0.25]" : !c.href ? "min-w-9 shrink" : i === 0 ? "min-w-11 shrink" : "min-w-16 shrink"}`}>
              {i > 0 && (
                <span aria-hidden="true" className="w-5 shrink-0 text-center">
                  ›
                </span>
              )}
              {c.href ? (
                <Link href={c.href} className="block min-h-11 min-w-11 truncate leading-11 hover:text-accent focus-visible:-outline-offset-2">
                  {c.name}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className={`block min-w-0 truncate leading-11 ${last ? "font-medium text-foreground" : ""}`}>
                  {c.name}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
