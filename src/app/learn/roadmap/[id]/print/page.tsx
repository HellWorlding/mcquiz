import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/contexts/access/server";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { loadLessonPrint } from "@/contexts/curriculum/ui/loaders";
import { LessonPrintSheet } from "@/contexts/curriculum/ui/components/PrintSheet";
import { loadHiddenUnitIds } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "레슨 인쇄" };

/**
 * 레슨 인쇄 화면 (/learn/roadmap/[id]/print): 과목의 게시 레슨 전체를 한 문서로. 브라우저 "PDF 로 저장" 으로 파일을 만든다(서버 PDF 없음).
 * 세션 클라이언트 + RLS 로 읽는다 — 읽을 수 없는 과목은 404, 초안은 편집자에게만(표시 포함). 게스트는 레슨 표가 anon 에 닫혀 있어 로그인으로 보낸다.
 */
export default async function RoadmapPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/learn/roadmap/${id}/print`)}`);
  // 숨긴 단원(하위 포함)의 레슨은 인쇄에서 뺀다 — 로드맵 지도와 같은 규칙 (D-053)
  const units = listUnits(id);
  const [subject, view] = await Promise.all([getSubject(id), loadLessonPrint(id, units, units.then((u) => loadHiddenUnitIds(u)))]);
  if (!subject) notFound();
  if (!view.ok) {
    const t = await getT();
    return <p role="alert" className="card text-bad">{t("print.load_failed")}</p>;
  }
  return <LessonPrintSheet subjectName={subject.name} view={view.data} backHref={`/learn/roadmap/${id}`} />;
}
