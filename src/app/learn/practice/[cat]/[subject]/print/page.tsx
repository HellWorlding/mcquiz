import { notFound, redirect } from "next/navigation";
import { subjectHref } from "@/contexts/catalog";
import { getSubject } from "@/contexts/catalog/ui/loaders";
import { loadWorksheet, parseWorksheetParams } from "@/contexts/learning/ui/loaders";
import { WorksheetSheet } from "@/contexts/learning/ui/components/WorksheetSheet";
import { PrintButton } from "@/contexts/curriculum/ui/components/PrintButton";
import { getT } from "@/shared/i18n/server";
import { locate, queryOf, type SearchParams } from "../../../../_address/locate";

export const metadata = { title: "문제지 인쇄" };

/**
 * 문제지 인쇄 화면 (/learn/practice/<대분류>/<과목>/print?units=a,b&mode=questions|answers|explanations).
 * 읽기 권한은 과목 화면과 같다(RLS): 읽을 수 없는 과목은 404, 모의고사 전용 과목은 모의고사 화면으로.
 */
export default async function WorksheetPage({ params, searchParams }: { params: Promise<{ cat: string; subject: string }>; searchParams: Promise<SearchParams> }) {
  const [{ cat, subject: seg }, sp] = await Promise.all([params, searchParams]);
  const t = await getT();
  const loc = await locate("practice", { category: cat, subject: seg }, { tail: ["print"], query: queryOf(sp) });
  if (!loc) return <p role="alert" className="card text-bad">{t("print.load_failed")}</p>;
  const id = loc.subject.id;
  if (loc.subject.examOnly) redirect(`${subjectHref("exam", loc.address)}${queryOf(sp, ["units", "mode"])}`);
  const subject = await getSubject(id);
  if (!subject) notFound();
  const { unitIds, mode } = parseWorksheetParams(sp);
  const sheet = await loadWorksheet(id, unitIds);
  if (!sheet.ok) return <p role="alert" className="card text-bad">{t("print.load_failed")}</p>;
  return <WorksheetSheet subjectName={subject.name} base={subjectHref("practice", loc.address)} unitsParam={unitIds.join(",")} mode={mode} sheet={sheet.data} printButton={<PrintButton />} />;
}
