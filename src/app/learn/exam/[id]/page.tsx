import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/contexts/access/server";
import { getSubject, listSets } from "@/contexts/catalog/ui/loaders";
import { loadExamHistory } from "@/contexts/learning/ui/loaders";
import { ExamSetList } from "@/contexts/learning/ui/components/ExamSetList";
import { ExamHistory } from "@/contexts/learning/ui/components/ExamHistory";

/** 모의고사 모드의 과목 화면: 세트별 모의고사 입구와 지난 응시 기록 */
export default async function ExamSubjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const subject = await getSubject(id);
  if (!subject) notFound();
  // 모의고사는 전용 과목만 (D-052). 일반 과목은 문제 풀기 화면으로 (관리자도 같다)
  if (!subject.examOnly) redirect(`/learn/practice/${id}`);
  const userP = getCurrentUser();
  const [setsR, user, history] = await Promise.all([
    listSets(id),
    userP,
    // 지난 모의고사: 로그인 사용자만 (게스트는 부르지 않는다)
    userP.then((u) => (u ? loadExamHistory(id) : null)),
  ]);
  if (!setsR.ok) {
    return <p role="alert" className="card text-bad">과목 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      <ExamSetList subject={subject} sets={setsR.data} loggedIn={!!user} />
      {history?.ok && <ExamHistory rows={history.data} />}
    </div>
  );
}
