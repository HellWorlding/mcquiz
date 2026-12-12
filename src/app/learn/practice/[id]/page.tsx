import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/contexts/access/server";
import { buildTree } from "@/contexts/catalog";
import { countQuestionsByCollection, countQuestionsByUnit, getSubject, getUnitTree, listCollections, listSets } from "@/contexts/catalog/ui/loaders";
import { getUnitAttemptCounts, getUnitProgress, getUnitRoundScores, listUnfinishedSessions } from "@/contexts/learning/ui/loaders";
import { PracticeStart } from "@/contexts/learning/ui/components/PracticeStart";

/** 문제 풀기 모드의 과목 화면: 단원·묶음·세트를 골라 푼다. 모의고사는 /learn/exam/[id] */
export default async function PracticePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const subject = await getSubject(id);
  if (!subject) notFound();
  // 모의고사 전용 과목은 일반 풀이를 서버가 거부한다 → 모의고사 화면으로
  if (subject.examOnly) redirect(`/learn/exam/${id}`);
  const [units, setsR, collections, unitCounts, collectionCountsR, user, sessions, unitRounds, unitProgress, unitRoundScores] = await Promise.all([
    getUnitTree(id),
    listSets(id),
    listCollections(id),
    countQuestionsByUnit(id),
    countQuestionsByCollection(id),
    getCurrentUser(),
    listUnfinishedSessions(id),
    getUnitAttemptCounts(id),
    getUnitProgress(id),
    getUnitRoundScores(id),
  ]);
  if (!setsR.ok || !collectionCountsR.ok) {
    return <p role="alert" className="card text-bad">과목 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p>;
  }
  return (
    <PracticeStart
      subject={subject}
      units={units}
      sets={setsR.data}
      collections={buildTree(collections)}
      unitCounts={unitCounts}
      unitRounds={unitRounds}
      unitProgress={unitProgress}
      unitRoundScores={unitRoundScores}
      collectionCounts={collectionCountsR.data}
      user={user ? { id: user.id, isAdmin: user.isAdmin } : null}
      sessions={sessions}
    />
  );
}
