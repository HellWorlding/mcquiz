import Link from "next/link";
import { notFound } from "next/navigation";
import { subjectHref, subjectLabel, unitSegments } from "@/contexts/catalog";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { printHref, summaryUnitHref } from "@/contexts/curriculum";
import { loadSummaryMap } from "@/contexts/curriculum/ui/loaders";
import { KeywordSummaryMap } from "@/contexts/curriculum/ui/components/KeywordSummaryView";
import { loadHiddenUnitIds } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";
import { crumbCategoryName, locate, queryOf, redirectOldAddress, type SearchParams } from "../../../_address/locate";
import { SubjectCrumbs } from "../../../_address/Crumbs";

/** 강 화면 링크. 단원 목록을 못 읽었거나 단원을 못 찾으면 null(누를 수 없는 칸) — 과목 주소 끝에 / 만 붙은 링크를 만들지 않는다 */
const unitLink = (base: string, units: Parameters<typeof unitSegments>[0], unitId: string): string | null => {
  const segs = unitSegments(units, unitId);
  return segs.length > 0 ? summaryUnitHref(base, segs) : null;
};

/**
 * 키워드 요약 모드의 과목 화면 /learn/summary/<대분류>/<과목> = 목차 지도 (2026-12-26 결정 "로드맵처럼"): 단원 칸을 누르면 강 화면(…/<단원 칸>)으로 간다.
 * 본문 없는 요약 목록과 과목 단위 행(결론·마무리)만 읽는다. 요약은 세션 클라이언트 + RLS 로 게시된 것만(편집자는 초안도).
 * 숨긴 단원(하위 포함, D-053)은 지도에서 빠진다. 게스트(비로그인): 공개 과목만 — 로더가 게스트용 DB 함수(curriculum.guest_summaries)로 읽고,
 * 과목 자체를 못 읽으면(제한 과목) 404. 인쇄(/print)는 예전처럼 과목 전체.
 * 옛 주소(/learn/summary/<과목 id>?unit=<단원 id>, …/<과목 id>/print)는 이 자리·[cat] 자리로 와서 지금 주소로 넘어간다.
 */
export default async function SummaryPage({ params, searchParams }: { params: Promise<{ cat: string; subject: string }>; searchParams: Promise<SearchParams> }) {
  const [{ cat, subject: seg }, sp] = await Promise.all([params, searchParams]);
  const t = await getT();
  const failed = <p role="alert" className="card text-bad">{t("summary.load_failed")}</p>;
  if ((await redirectOldAddress("summary", cat, [seg], sp)) === null) return failed;
  const loc = await locate("summary", { category: cat, subject: seg }, { query: queryOf(sp) });
  if (!loc) return failed;
  const id = loc.subject.id;
  const units = listUnits(id);
  // 숨긴 단원 읽기도 요약·과목 읽기와 함께 보낸다
  const hidden = loadHiddenUnitIds(units);
  const [subject, page, unitList, catName] = await Promise.all([getSubject(id), loadSummaryMap(id, units, hidden), units.catch(() => []), crumbCategoryName(loc)]);
  if (!subject) notFound();
  if (!page.ok) return failed;
  const base = subjectHref("summary", loc.address);
  return (
    <>
      <SubjectCrumbs mode="summary" address={loc.address} categoryName={catName} subjectName={subjectLabel(subject)} />
      <div className="flex flex-col gap-4">
        {page.data.printable && (
          <Link href={printHref(base)} className="btn-secondary btn-sm self-end">
            {t("print.open")}
          </Link>
        )}
        <KeywordSummaryMap unitHref={(u) => unitLink(base, unitList, u)} subjectName={subject.name} page={page.data} />
      </div>
    </>
  );
}
