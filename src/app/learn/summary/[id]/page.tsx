import Link from "next/link";
import { notFound } from "next/navigation";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { printPath } from "@/contexts/curriculum";
import { loadSummaryView } from "@/contexts/curriculum/ui/loaders";
import { KeywordSummaryView } from "@/contexts/curriculum/ui/components/KeywordSummaryView";
import { withoutHiddenSections } from "@/contexts/learning";
import { loadHiddenUnitIds } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";

/**
 * 키워드 요약 모드의 과목 화면. 요약은 세션 클라이언트 + RLS 로 게시된 것만 읽는다.
 * 게스트(비로그인): 공개 과목만 — 로더가 게스트용 DB 함수(curriculum.guest_summaries)로 읽고, 과목 자체를 못 읽으면(제한 과목) 404.
 */
export default async function SummaryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const units = listUnits(id);
  const [subject, view, unitList] = await Promise.all([getSubject(id), loadSummaryView(id, units), units]);
  if (!subject) notFound();
  const t = await getT();
  if (!view.ok) return <p role="alert" className="card text-bad">{t("summary.load_failed")}</p>;
  // 숨긴 단원(하위 포함)의 칸은 뺀다 (D-053)
  const data = withoutHiddenSections(view.data, await loadHiddenUnitIds(unitList));
  const hasContent = data.conclusion || data.wrapUp || data.sections.length > 0;
  return (
    <div className="flex flex-col gap-4">
      {hasContent && (
        <Link href={printPath("summary", id)} className="btn-secondary btn-sm self-end">
          {t("print.open")}
        </Link>
      )}
      <KeywordSummaryView subjectName={subject.name} view={data} />
    </div>
  );
}
