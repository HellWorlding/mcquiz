import { notFound, redirect } from "next/navigation";
import { getSubjectByRls, getUnitTreeByRls } from "@/contexts/catalog/ui/loaders";
import { expandHiddenUnits, pruneTree } from "@/contexts/learning";
import { flattenTree, subjectHref, subjectLabel } from "@/contexts/catalog";
import { loadPracticeOverview } from "@/contexts/learning/ui/loaders";
import { PracticeStart } from "@/contexts/learning/ui/components/PracticeStart";
import { getT } from "@/shared/i18n/server";
import { crumbCategoryName, locate, queryOf, redirectOldAddress, type SearchParams } from "../../../_address/locate";
import { SubjectCrumbs } from "../../../_address/Crumbs";

/** 기다리지 않을 수도 있는 약속: 먼저 끝난 실패가 처리되지 않은 거부로 남지 않게 한다(기다리는 쪽은 원래 오류를 그대로 받는다) */
const started = <T,>(p: Promise<T>): Promise<T> => {
  p.catch(() => {});
  return p;
};

/**
 * 문제 풀기 모드의 과목 화면 /learn/practice/<대분류>/<과목>: 단원을 골라 푼다 (묶음·세트는 보이지 않는다). 모의고사는 /learn/exam/<대분류>/<과목>.
 * 옛 /learn/practice/<과목 id>/print 도 이 자리로 와서 지금 주소로 넘어간다.
 */
export default async function PracticePage({ params, searchParams }: { params: Promise<{ cat: string; subject: string }>; searchParams: Promise<SearchParams> }) {
  const [{ cat, subject: seg }, sp] = await Promise.all([params, searchParams]);
  const t = await getT();
  if ((await redirectOldAddress("practice", cat, [seg], sp)) === null) return <p role="alert" className="card text-bad">{t("learn.load_failed")}</p>;
  const loc = await locate("practice", { category: cat, subject: seg }, { query: queryOf(sp) });
  if (!loc) return <p role="alert" className="card text-bad">{t("learn.load_failed")}</p>;
  const id = loc.subject.id;
  // 모의고사 전용 과목은 일반 풀이를 서버가 거부한다 → 모의고사 화면으로
  if (loc.subject.examOnly) redirect(`${subjectHref("exam", loc.address)}${queryOf(sp)}`);
  // 이 화면은 사용자 조회(auth.getUser + 프로필)를 기다리지 않는다. 읽기 세 개를 함께 보내고, 보이는 범위는 RLS 가 정한다.
  // 화면 숫자(문항 수·풀이 분포·회독 점수·진행·끝내지 않은 퀴즈)와 내가 숨긴 단원·로그인 여부는 DB 함수 한 번(learning.practice_overview)이다
  const subject = started(getSubjectByRls(id));
  const tree = started(getUnitTreeByRls(id));
  const overview = started(loadPracticeOverview(id));
  const categoryName = crumbCategoryName(loc);
  const s = await subject;
  if (!s) notFound();
  const [allUnits, o, catName] = await Promise.all([tree, overview, categoryName]);
  // 내가 숨긴 단원(하위 포함)은 단원 고르기에서 뺀다 (D-053)
  const units = pruneTree(allUnits, expandHiddenUnits(flattenTree(allUnits), o.hiddenUnitIds));
  return (
    <>
      <SubjectCrumbs mode="practice" address={loc.address} categoryName={catName} subjectName={subjectLabel(s)} />
      <PracticeStart
        subject={s}
        units={units}
        unitCounts={o.unitCounts}
        unitRounds={o.unitRounds}
        unitProgress={o.unitProgress}
        unitRoundScores={o.unitRoundScores}
        sessions={o.sessions}
        canHide={o.signedIn}
        base={subjectHref("practice", loc.address)}
      />
    </>
  );
}
