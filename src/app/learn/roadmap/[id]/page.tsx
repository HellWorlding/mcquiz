import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/contexts/access/server";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { buildRoadmap } from "@/contexts/curriculum";
import { loadLessonMap } from "@/contexts/curriculum/ui/loaders";
import { RoadmapMap } from "@/contexts/curriculum/ui/components/RoadmapMap";
import { isCompleted } from "@/contexts/learning";
import { loadLessonProgress } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";

/**
 * 학습 로드맵 모드의 과목 화면: 지그재그 지도. 레슨은 메타만(본문 없음), 세션 클라이언트 + RLS 로 게시된 것만 읽는다.
 * 게스트: 레슨 표는 anon 에 열려 있지 않고 게스트용 읽기 모델 함수도 없다 → 로그인으로 보낸다(요약 화면과 같게). 읽을 수 없는 과목은 404.
 */
export default async function RoadmapPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/learn/roadmap/${id}`)}`);
  const [subject, map, units, progress] = await Promise.all([getSubject(id), loadLessonMap(id), listUnits(id), loadLessonProgress(id)]);
  if (!subject) notFound();
  if (!map.lessons.ok || !map.tracks.ok) {
    const t = await getT();
    return <p role="alert" className="card text-bad">{t("roadmap.load_failed")}</p>;
  }
  const { stops } = buildRoadmap(map.lessons.data, units, map.tracks.data);
  const completedIds = progress.filter(isCompleted).map((p) => p.lessonId);
  return <RoadmapMap subjectId={id} subjectName={subject.name} stops={stops} completedIds={completedIds} />;
}
