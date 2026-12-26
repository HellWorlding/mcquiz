import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { printPath, summaryUnitParam, summaryUnitPath } from "@/contexts/curriculum";
import { loadSummaryMap } from "@/contexts/curriculum/ui/loaders";
import { KeywordSummaryMap } from "@/contexts/curriculum/ui/components/KeywordSummaryView";
import { loadHiddenUnitIds } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";

/**
 * 키워드 요약 모드의 과목 화면 = 목차 지도 (2026-12-26 결정 "로드맵처럼"): 단원 칸을 누르면 강 화면(/unit/[unitId])으로 간다.
 * 본문 없는 요약 목록과 과목 단위 행(결론·마무리)만 읽는다. 요약은 세션 클라이언트 + RLS 로 게시된 것만(편집자는 초안도).
 * 숨긴 단원(하위 포함, D-053)은 지도에서 빠진다. 게스트(비로그인): 공개 과목만 — 로더가 게스트용 DB 함수(curriculum.guest_summaries)로 읽고,
 * 과목 자체를 못 읽으면(제한 과목) 404. 인쇄(/print)는 예전처럼 과목 전체.
 * 예전 주소 ?unit=<단원 id>(1강씩 보기 고르기 줄)는 강 화면 주소로 넘긴다.
 */
export default async function SummaryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ unit?: string | string[] }> }) {
  const [{ id }, { unit }] = await Promise.all([params, searchParams]);
  // uuid 모양이 아닌 ?unit= 은 무시하고 목차를 보인다
  const legacy = summaryUnitParam(unit);
  if (legacy) redirect(summaryUnitPath(id, legacy));
  const units = listUnits(id);
  // 숨긴 단원 읽기도 요약·과목 읽기와 함께 보낸다
  const hidden = loadHiddenUnitIds(units);
  const [subject, page, t] = await Promise.all([getSubject(id), loadSummaryMap(id, units, hidden), getT()]);
  if (!subject) notFound();
  if (!page.ok) return <p role="alert" className="card text-bad">{t("summary.load_failed")}</p>;
  return (
    <div className="flex flex-col gap-4">
      {page.data.printable && (
        <Link href={printPath("summary", id)} className="btn-secondary btn-sm self-end">
          {t("print.open")}
        </Link>
      )}
      <KeywordSummaryMap subjectId={id} subjectName={subject.name} page={page.data} />
    </div>
  );
}
