import Link from "next/link";
import { notFound } from "next/navigation";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { printPath } from "@/contexts/curriculum";
import { loadSummaryUnitPage } from "@/contexts/curriculum/ui/loaders";
import { KeywordSummaryView } from "@/contexts/curriculum/ui/components/KeywordSummaryView";
import { loadHiddenUnitIds } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";

/**
 * 키워드 요약 모드의 과목 화면. 1강씩 본다 (2026-12-26 결정): ?unit=<단원 id> 의 요약만 읽고, 없거나 숨긴·모르는 단원이면 요약 있는 첫 단원.
 * 요약은 세션 클라이언트 + RLS 로 게시된 것만 읽는다. 숨긴 단원(하위 포함, D-053)은 고르기 줄과 화면에서 빠진다.
 * 게스트(비로그인): 공개 과목만 — 로더가 게스트용 DB 함수(curriculum.guest_summaries)로 읽고, 과목 자체를 못 읽으면(제한 과목) 404.
 * 인쇄(/print)는 예전처럼 과목 전체.
 */
export default async function SummaryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ unit?: string | string[] }> }) {
  const [{ id }, { unit }] = await Promise.all([params, searchParams]);
  const units = listUnits(id);
  // 숨긴 단원 읽기도 요약·과목 읽기와 함께 보낸다
  const hidden = loadHiddenUnitIds(units);
  const [subject, page, t] = await Promise.all([getSubject(id), loadSummaryUnitPage(id, units, hidden, typeof unit === "string" ? unit : null), getT()]);
  if (!subject) notFound();
  if (!page.ok) return <p role="alert" className="card text-bad">{t("summary.load_failed")}</p>;
  return (
    <div className="flex flex-col gap-4">
      {page.data.printable && (
        <Link href={printPath("summary", id)} className="btn-secondary btn-sm self-end">
          {t("print.open")}
        </Link>
      )}
      <KeywordSummaryView subjectId={id} subjectName={subject.name} view={page.data.view} choice={page.data.choice} />
    </div>
  );
}
