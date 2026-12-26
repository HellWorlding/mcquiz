import { notFound } from "next/navigation";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { loadSummaryView } from "@/contexts/curriculum/ui/loaders";
import { SummaryPrintSheet } from "@/contexts/curriculum/ui/components/PrintSheet";
import { withoutHiddenSections } from "@/contexts/learning";
import { loadHiddenUnitIds } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "요약 인쇄" };

/**
 * 키워드 요약 인쇄 화면 (/learn/summary/[id]/print). 요약 화면과 같은 읽기 경로: 게스트는 공개 과목의 게시 요약만(guest_summaries),
 * 과목을 읽을 수 없으면(제한 과목) 404. 초안은 편집자에게만 RLS 가 준다.
 */
export default async function SummaryPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const units = listUnits(id);
  // 숨긴 단원 읽기도 요약·과목 읽기와 함께 보낸다
  const [subject, view, hidden] = await Promise.all([getSubject(id), loadSummaryView(id, units), loadHiddenUnitIds(units)]);
  if (!subject) notFound();
  if (!view.ok) {
    const t = await getT();
    return <p role="alert" className="card text-bad">{t("print.load_failed")}</p>;
  }
  return <SummaryPrintSheet subjectName={subject.name} view={withoutHiddenSections(view.data, hidden)} backHref={`/learn/summary/${id}`} />;
}
