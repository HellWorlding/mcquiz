import { notFound } from "next/navigation";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { loadSummaryUnit } from "@/contexts/curriculum/ui/loaders";
import { KeywordSummaryUnit } from "@/contexts/curriculum/ui/components/KeywordSummaryView";
import { loadHiddenUnitIds } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";

/**
 * 키워드 요약 강 화면 (/learn/summary/[id]/unit/[unitId], 레슨 화면 /learn/roadmap/[id]/lesson/[lessonId] 와 같은 모양):
 * 한 단원의 키워드·마무리와 끝의 "다음 강 ›"·"목차로 돌아가기". 그 단원 행과 과목 단위 행만 본문을 읽는다.
 * 볼 수 없는 단원(모르는 id·숨김 D-053·요약 없음·학습자에게 초안뿐)은 404 — 레슨 화면이 못 읽는 레슨을 404 로 두는 것과 같게.
 * 게스트(비로그인): 공개 과목만 — guest_summaries 로 과목 전체 게시 요약을 읽어 서버에서 이 단원만 남긴다. 제한 과목은 404.
 */
export default async function SummaryUnitPage({ params }: { params: Promise<{ id: string; unitId: string }> }) {
  const { id, unitId } = await params;
  const units = listUnits(id);
  // 숨긴 단원 읽기도 요약·과목 읽기와 함께 보낸다
  const hidden = loadHiddenUnitIds(units);
  const [subject, page, t] = await Promise.all([getSubject(id), loadSummaryUnit(id, unitId, units, hidden), getT()]);
  if (!subject) notFound();
  if (!page.ok) return <p role="alert" className="card text-bad">{t("summary.load_failed")}</p>;
  if (!page.data) notFound();
  return <KeywordSummaryUnit subjectId={id} subjectName={subject.name} page={page.data} />;
}
