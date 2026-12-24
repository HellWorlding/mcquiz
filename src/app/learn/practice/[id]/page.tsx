import { notFound, redirect } from "next/navigation";
import { countQuestionsByUnit, getSubject, getUnitTree } from "@/contexts/catalog/ui/loaders";
import { getUnitAttemptCounts, getUnitProgress, getUnitRoundScores, listUnfinishedSessions } from "@/contexts/learning/ui/loaders";
import { PracticeStart } from "@/contexts/learning/ui/components/PracticeStart";

/** 문제 풀기 모드의 과목 화면: 단원을 골라 푼다 (묶음·세트는 보이지 않는다). 모의고사는 /learn/exam/[id] */
export default async function PracticePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const subject = await getSubject(id);
  if (!subject) notFound();
  // 모의고사 전용 과목은 일반 풀이를 서버가 거부한다 → 모의고사 화면으로
  if (subject.examOnly) redirect(`/learn/exam/${id}`);
  const [units, unitCounts, sessions, unitRounds, unitProgress, unitRoundScores] = await Promise.all([
    getUnitTree(id),
    countQuestionsByUnit(id),
    listUnfinishedSessions(id),
    getUnitAttemptCounts(id),
    getUnitProgress(id),
    getUnitRoundScores(id),
  ]);
  return (
    <PracticeStart
      subject={subject}
      units={units}
      unitCounts={unitCounts}
      unitRounds={unitRounds}
      unitProgress={unitProgress}
      unitRoundScores={unitRoundScores}
      sessions={sessions}
    />
  );
}
