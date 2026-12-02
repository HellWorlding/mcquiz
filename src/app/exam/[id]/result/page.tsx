import { redirect } from "next/navigation";
import { requireUser } from "@/contexts/access/server";
import { flattenTree } from "@/contexts/catalog";
import { getUnitTree } from "@/contexts/catalog/ui/loaders";
import { EXAM_NOT_SUBMITTED } from "@/contexts/learning";
import { loadExamResult } from "@/contexts/learning/ui/loaders";
import { ExamResult } from "@/contexts/learning/ui/components/ExamResult";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "모의고사 결과" };

export default async function ExamResultPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireUser(`/exam/${id}/result`);
  const r = await loadExamResult(id);
  if (!r.ok && r.error === EXAM_NOT_SUBMITTED) redirect(`/exam/${id}`);
  if (!r.ok) {
    const t = await getT();
    return (
      <section className="card">
        <h1 className="text-2xl font-bold">{t("exam.result.title")}</h1>
        <p className="text-sm text-muted">{t("exam.not_found")}</p>
      </section>
    );
  }
  const units = flattenTree(await getUnitTree(r.data.sitting.subjectId)).map((u) => ({ id: u.id, parent_id: u.parentId, no: u.no, title: u.title }));
  return <ExamResult view={r.data} units={units} />;
}
