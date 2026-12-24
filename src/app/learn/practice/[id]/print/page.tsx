import { notFound, redirect } from "next/navigation";
import { getSubject } from "@/contexts/catalog/ui/loaders";
import { loadWorksheet, parseWorksheetParams } from "@/contexts/learning/ui/loaders";
import { WorksheetSheet } from "@/contexts/learning/ui/components/WorksheetSheet";
import { PrintButton } from "@/contexts/curriculum/ui/components/PrintButton";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "문제지 인쇄" };

/**
 * 문제지 인쇄 화면 (/learn/practice/[id]/print?units=a,b&mode=questions|answers|explanations).
 * 읽기 권한은 과목 화면과 같다(RLS): 읽을 수 없는 과목은 404, 모의고사 전용 과목은 모의고사 화면으로.
 */
export default async function WorksheetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ units?: string | string[]; mode?: string | string[] }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const subject = await getSubject(id);
  if (!subject) notFound();
  if (subject.examOnly) redirect(`/learn/exam/${id}`);
  const { unitIds, mode } = parseWorksheetParams(sp);
  const sheet = await loadWorksheet(id, unitIds);
  if (!sheet.ok) {
    const t = await getT();
    return <p role="alert" className="card text-bad">{t("print.load_failed")}</p>;
  }
  return <WorksheetSheet subjectName={subject.name} subjectId={id} unitsParam={unitIds.join(",")} mode={mode} sheet={sheet.data} printButton={<PrintButton />} />;
}
