import { notFound, redirect } from "next/navigation";
import { countQuestionsByUnit, getSubject, getUnitTree } from "@/contexts/catalog/ui/loaders";
import { pruneTree } from "@/contexts/learning";
import { flattenTree } from "@/contexts/catalog";
import { getCurrentUser } from "@/contexts/access/server";
import { loadHiddenUnitIds, getUnitAttemptCounts, getUnitProgress, getUnitRoundScores, listUnfinishedSessions } from "@/contexts/learning/ui/loaders";
import { PracticeStart } from "@/contexts/learning/ui/components/PracticeStart";

/** 문제 풀기 모드의 과목 화면: 단원을 골라 푼다 (묶음·세트는 보이지 않는다). 모의고사는 /learn/exam/[id] */
export default async function PracticePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // 과목과 사용자는 서로 상관없다 → 함께 읽는다
  const [subject, user] = await Promise.all([getSubject(id), getCurrentUser()]);
  if (!subject) notFound();
  // 모의고사 전용 과목은 일반 풀이를 서버가 거부한다 → 모의고사 화면으로
  if (subject.examOnly) redirect(`/learn/exam/${id}`);
  // 아래 로더 7개는 요청당 실행기 하나를 나눠 써서 같은 순간 DB 로 가는 조회는 DB_CONCURRENCY 개 이하다
  const treeP = getUnitTree(id);
  const [allUnits, unitCounts, sessions, unitRounds, unitProgress, unitRoundScores, hiddenUnitIds] = await Promise.all([
    treeP,
    countQuestionsByUnit(id),
    listUnfinishedSessions(id),
    getUnitAttemptCounts(id),
    getUnitProgress(id),
    getUnitRoundScores(id),
    // 내가 숨긴 단원(하위 포함)은 단원 고르기에서 뺀다 (D-053). 숨김 조회도 같은 묶음에서 함께 보낸다
    loadHiddenUnitIds(treeP.then(flattenTree)),
  ]);
  const units = pruneTree(allUnits, hiddenUnitIds);
  return (
    <PracticeStart
      subject={subject}
      units={units}
      unitCounts={unitCounts}
      unitRounds={unitRounds}
      unitProgress={unitProgress}
      unitRoundScores={unitRoundScores}
      sessions={sessions}
      canHide={!!user}
    />
  );
}
