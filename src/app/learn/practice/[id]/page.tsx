import { notFound, redirect } from "next/navigation";
import { getSubjectByRls, getUnitTreeByRls } from "@/contexts/catalog/ui/loaders";
import { pruneTree } from "@/contexts/learning";
import { flattenTree } from "@/contexts/catalog";
import { getCurrentUser } from "@/contexts/access/server";
import { loadHiddenUnitIds, loadPracticeOverview } from "@/contexts/learning/ui/loaders";
import { PracticeStart } from "@/contexts/learning/ui/components/PracticeStart";

/** 기다리지 않을 수도 있는 약속: 먼저 끝난 실패가 처리되지 않은 거부로 남지 않게 한다(기다리는 쪽은 원래 오류를 그대로 받는다) */
const started = <T,>(p: Promise<T>): Promise<T> => {
  p.catch(() => {});
  return p;
};

/** 문제 풀기 모드의 과목 화면: 단원을 골라 푼다 (묶음·세트는 보이지 않는다). 모의고사는 /learn/exam/[id] */
export default async function PracticePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // 과목·단원·화면 숫자는 사용자 조회를 기다리지 않고 바로 보낸다(보이는 범위는 RLS 가 정한다).
  // 화면 숫자(문항 수·풀이 분포·회독 점수·진행·끝내지 않은 퀴즈)는 DB 함수 한 번(learning.practice_overview)이다
  const user = started(getCurrentUser());
  const subject = started(getSubjectByRls(id));
  const tree = started(getUnitTreeByRls(id));
  const overview = started(loadPracticeOverview(id));
  // 내가 숨긴 단원(하위 포함)은 단원 고르기에서 뺀다 (D-053). 숨김은 사용자 조회 뒤에 읽으므로 함께 출발시킨다
  const hidden = started(loadHiddenUnitIds(tree.then(flattenTree)));
  const s = await subject;
  if (!s) notFound();
  // 모의고사 전용 과목은 일반 풀이를 서버가 거부한다 → 모의고사 화면으로
  if (s.examOnly) redirect(`/learn/exam/${id}`);
  const [allUnits, o, hiddenUnitIds, u] = await Promise.all([tree, overview, hidden, user]);
  const units = pruneTree(allUnits, hiddenUnitIds);
  return (
    <PracticeStart
      subject={s}
      units={units}
      unitCounts={o.unitCounts}
      unitRounds={o.unitRounds}
      unitProgress={o.unitProgress}
      unitRoundScores={o.unitRoundScores}
      sessions={o.sessions}
      canHide={!!u}
    />
  );
}
