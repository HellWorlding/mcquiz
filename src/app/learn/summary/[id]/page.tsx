import { notFound } from "next/navigation";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { loadSummaryView } from "@/contexts/curriculum/ui/loaders";
import { KeywordSummaryView } from "@/contexts/curriculum/ui/components/KeywordSummaryView";
import { getT } from "@/shared/i18n/server";

/**
 * 키워드 요약 모드의 과목 화면. 요약은 세션 클라이언트 + RLS 로 게시된 것만 읽는다.
 * 게스트(비로그인): 공개 과목만 — 로더가 게스트용 DB 함수(curriculum.guest_summaries)로 읽고, 과목 자체를 못 읽으면(제한 과목) 404.
 */
export default async function SummaryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [subject, view] = await Promise.all([getSubject(id), loadSummaryView(id, listUnits(id))]);
  if (!subject) notFound();
  if (!view.ok) {
    const t = await getT();
    return <p role="alert" className="card text-bad">{t("summary.load_failed")}</p>;
  }
  return <KeywordSummaryView subjectName={subject.name} view={view.data} />;
}
