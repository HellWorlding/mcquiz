import { notFound } from "next/navigation";
import { getCurrentUser } from "@/contexts/access/server";
import { buildTree } from "@/contexts/catalog";
import { countQuestionsByCollection, countQuestionsByUnit, getSubject, getUnitTree, listCollections, listSets } from "@/contexts/catalog/ui/loaders";
import { getUnitAttemptCounts, getUnitProgress, getUnitRoundScores, listUnfinishedSessions, loadExamHistory } from "@/contexts/learning/ui/loaders";
import { QuizStart } from "@/contexts/learning/ui/components/QuizStart";
import { ExamHistory } from "@/contexts/learning/ui/components/ExamHistory";

export default async function SubjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const subject = await getSubject(id);
  if (!subject) notFound();
  const userP = getCurrentUser();
  const [units, setsR, collections, unitCounts, collectionCountsR, user, sessions, unitRounds, unitProgress, unitRoundScores, history] = await Promise.all([
    getUnitTree(id),
    listSets(id),
    listCollections(id),
    countQuestionsByUnit(id),
    countQuestionsByCollection(id),
    userP,
    listUnfinishedSessions(id),
    getUnitAttemptCounts(id),
    getUnitProgress(id),
    getUnitRoundScores(id),
    // 지난 모의고사: 로그인 사용자만 (게스트는 부르지 않는다)
    userP.then((u) => (u ? loadExamHistory(id) : null)),
  ]);
  if (!setsR.ok || !collectionCountsR.ok) {
    return <p role="alert" className="card text-bad">과목 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p>;
  }
  const sets = setsR.data;
  const collectionCounts = collectionCountsR.data;
  return (
    <div className="flex flex-col gap-4">
      <QuizStart
        subject={subject}
        units={units}
        sets={sets}
        collections={buildTree(collections)}
        unitCounts={unitCounts}
        unitRounds={unitRounds}
        unitProgress={unitProgress}
        unitRoundScores={unitRoundScores}
        collectionCounts={collectionCounts}
        user={user ? { id: user.id, isAdmin: user.isAdmin } : null}
        sessions={sessions}
      />
      {history?.ok && <ExamHistory rows={history.data} />}
    </div>
  );
}
