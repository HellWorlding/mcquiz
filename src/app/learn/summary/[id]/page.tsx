import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/contexts/access/server";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { loadSummaryView } from "@/contexts/curriculum/ui/loaders";
import { KeywordSummaryView } from "@/contexts/curriculum/ui/components/KeywordSummaryView";
import { getT } from "@/shared/i18n/server";

/**
 * 키워드 요약 모드의 과목 화면. 요약은 세션 클라이언트 + RLS 로 게시된 것만 읽는다.
 * 게스트: 요약 표는 anon 에 열려 있지 않고 게스트용 읽기 모델 함수도 없다 → 로그인으로 보낸다. 읽을 수 없는 과목은 404.
 */
export default async function SummaryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/learn/summary/${id}`)}`);
  const [subject, view] = await Promise.all([getSubject(id), loadSummaryView(id, listUnits(id))]);
  if (!subject) notFound();
  if (!view.ok) {
    const t = await getT();
    return <p role="alert" className="card text-bad">{t("summary.load_failed")}</p>;
  }
  return <KeywordSummaryView subjectName={subject.name} view={view.data} />;
}
