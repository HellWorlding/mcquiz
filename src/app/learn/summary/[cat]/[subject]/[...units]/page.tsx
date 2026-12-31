import { notFound } from "next/navigation";
import { subjectHref, subjectLabel, unitSegments } from "@/contexts/catalog";
import { getSubject } from "@/contexts/catalog/ui/loaders";
import { summaryUnitHref } from "@/contexts/curriculum";
import { loadSummaryUnit } from "@/contexts/curriculum/ui/loaders";
import { KeywordSummaryUnit } from "@/contexts/curriculum/ui/components/KeywordSummaryView";
import { loadHiddenUnitIds } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";
import { crumbCategoryName, locate, queryOf, redirectOldAddress, type SearchParams } from "../../../../_address/locate";
import { SubjectCrumbs } from "../../../../_address/Crumbs";

/**
 * 키워드 요약 강 화면 (/learn/summary/<대분류>/<과목>/<단원 칸…>, 레슨 화면과 같은 모양):
 * 한 단원의 키워드·마무리와 끝의 "다음 강 ›"·"목차로 돌아가기". 그 단원 행과 과목 단위 행만 본문을 읽는다.
 * 옛 /learn/summary/<과목 id>/unit/<단원 id> 도 이 자리로 와서 지금 주소로 넘어간다.
 * 볼 수 없는 단원(모르는 칸·숨김 D-053·요약 없음·학습자에게 초안뿐)은 404 — 레슨 화면이 못 읽는 레슨을 404 로 두는 것과 같게.
 * 게스트(비로그인): 공개 과목만 — guest_summaries 로 과목 전체 게시 요약을 읽어 서버에서 이 단원만 남긴다. 제한 과목은 404.
 */
export default async function SummaryUnitPage({ params, searchParams }: { params: Promise<{ cat: string; subject: string; units: string[] }>; searchParams: Promise<SearchParams> }) {
  const [{ cat, subject: seg, units: segs }, sp] = await Promise.all([params, searchParams]);
  const t = await getT();
  const failed = <p role="alert" className="card text-bad">{t("summary.load_failed")}</p>;
  if ((await redirectOldAddress("summary", cat, [seg, ...segs], sp)) === null) return failed;
  const loc = await locate("summary", { category: cat, subject: seg, units: segs }, { query: queryOf(sp) });
  if (!loc || !loc.unitId) return failed;
  const id = loc.subject.id;
  const units = Promise.resolve(loc.units ?? []);
  // 숨긴 단원 읽기도 요약·과목 읽기와 함께 보낸다
  const hidden = loadHiddenUnitIds(units);
  const [subject, page, catName] = await Promise.all([getSubject(id), loadSummaryUnit(id, loc.unitId, units, hidden), crumbCategoryName(loc)]);
  if (!subject) notFound();
  if (!page.ok) return failed;
  if (!page.data) notFound();
  const base = subjectHref("summary", loc.address);
  const list = loc.units ?? [];
  return (
    <>
      <SubjectCrumbs mode="summary" address={loc.address} categoryName={catName} subjectName={subjectLabel(subject)} units={list} unitId={loc.unitId} />
      <KeywordSummaryUnit base={base} unitHref={(u) => summaryUnitHref(base, unitSegments(list, u))} subjectName={subject.name} page={page.data} />
    </>
  );
}
