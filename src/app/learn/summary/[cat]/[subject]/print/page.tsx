import { notFound } from "next/navigation";
import { subjectHref } from "@/contexts/catalog";
import { getSubject, listUnits } from "@/contexts/catalog/ui/loaders";
import { loadSummaryView } from "@/contexts/curriculum/ui/loaders";
import { SummaryPrintSheet } from "@/contexts/curriculum/ui/components/PrintSheet";
import { withoutHiddenSections } from "@/contexts/learning";
import { loadHiddenUnitIds } from "@/contexts/learning/ui/loaders";
import { getT } from "@/shared/i18n/server";
import { locate, queryOf, type SearchParams } from "../../../../_address/locate";

export const metadata = { title: "요약 인쇄" };

/**
 * 키워드 요약 인쇄 화면 (/learn/summary/<대분류>/<과목>/print). 요약 화면과 같은 읽기 경로: 게스트는 공개 과목의 게시 요약만(guest_summaries),
 * 과목을 읽을 수 없으면(제한 과목) 404. 초안은 편집자에게만 RLS 가 준다.
 */
export default async function SummaryPrintPage({ params, searchParams }: { params: Promise<{ cat: string; subject: string }>; searchParams: Promise<SearchParams> }) {
  const [{ cat, subject: seg }, sp] = await Promise.all([params, searchParams]);
  const t = await getT();
  const loc = await locate("summary", { category: cat, subject: seg }, { tail: ["print"], query: queryOf(sp) });
  if (!loc) return <p role="alert" className="card text-bad">{t("print.load_failed")}</p>;
  const id = loc.subject.id;
  const units = listUnits(id);
  // 숨긴 단원 읽기도 요약·과목 읽기와 함께 보내되, 기다리는 것은 그릴 때만 — 404·읽기 실패는 이 읽기를 기다리지 않는다.
  // 일찍 끝나는 길에서 이 promise 가 실패해도 처리되지 않은 거부가 되지 않게 빈 catch 를 붙여 둔다(아래 await 는 원래 promise 로 실패를 그대로 받는다)
  const hidden = loadHiddenUnitIds(units);
  hidden.catch(() => {});
  const [subject, view] = await Promise.all([getSubject(id), loadSummaryView(id, units)]);
  if (!subject) notFound();
  if (!view.ok) return <p role="alert" className="card text-bad">{t("print.load_failed")}</p>;
  return <SummaryPrintSheet subjectName={subject.name} view={withoutHiddenSections(view.data, await hidden)} backHref={subjectHref("summary", loc.address)} />;
}
