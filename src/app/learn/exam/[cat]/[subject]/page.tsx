import { notFound, redirect } from "next/navigation";
import { subjectHref, subjectLabel } from "@/contexts/catalog";
import { getAuthUser } from "@/contexts/access/server";
import { getSubject, listSets } from "@/contexts/catalog/ui/loaders";
import { loadExamHistory } from "@/contexts/learning/ui/loaders";
import { ExamSetList } from "@/contexts/learning/ui/components/ExamSetList";
import { ExamHistory } from "@/contexts/learning/ui/components/ExamHistory";
import { crumbCategoryName, locate, queryOf, type SearchParams } from "../../../_address/locate";
import { SubjectCrumbs } from "../../../_address/Crumbs";

const FAILED = <p role="alert" className="card text-bad">과목 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p>;

/** 모의고사 모드의 과목 화면 /learn/exam/<대분류>/<과목>: 세트별 모의고사 입구와 지난 응시 기록 */
export default async function ExamSubjectPage({ params, searchParams }: { params: Promise<{ cat: string; subject: string }>; searchParams: Promise<SearchParams> }) {
  const [{ cat, subject: seg }, sp] = await Promise.all([params, searchParams]);
  const loc = await locate("exam", { category: cat, subject: seg }, { query: queryOf(sp) });
  if (!loc) return FAILED;
  const id = loc.subject.id;
  // 모의고사는 전용 과목만 (D-052). 일반 과목은 문제 풀기 화면으로 (관리자도 같다)
  if (!loc.subject.examOnly) redirect(`${subjectHref("practice", loc.address)}${queryOf(sp)}`);
  const userP = getAuthUser();
  const [subject, setsR, user, history, catName] = await Promise.all([
    getSubject(id),
    listSets(id),
    userP,
    // 지난 모의고사: 로그인 사용자만 (게스트는 부르지 않는다)
    userP.then((u) => (u ? loadExamHistory(id) : null)),
    crumbCategoryName(loc),
  ]);
  if (!subject) notFound();
  if (!setsR.ok) return FAILED;
  return (
    <>
      <SubjectCrumbs mode="exam" address={loc.address} categoryName={catName} subjectName={subjectLabel(subject)} />
      <div className="flex flex-col gap-4">
        <ExamSetList subject={subject} sets={setsR.data} loggedIn={!!user} />
        {history?.ok && <ExamHistory rows={history.data} />}
      </div>
    </>
  );
}
