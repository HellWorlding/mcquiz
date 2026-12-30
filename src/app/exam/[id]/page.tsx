import { redirect } from "next/navigation";
import { requireUser } from "@/contexts/access/server";
import { EXAM_ALREADY_SUBMITTED } from "@/contexts/learning";
import { subjectHrefOf } from "@/contexts/catalog/ui/loaders";
import { loadExamPaper } from "@/contexts/learning/ui/loaders";
import { ExamRunner } from "@/contexts/learning/ui/components/ExamRunner";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "모의고사" };

export default async function ExamSittingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireUser(`/exam/${id}`);
  const r = await loadExamPaper(id);
  if (!r.ok && r.error === EXAM_ALREADY_SUBMITTED) redirect(`/exam/${id}/result`);
  if (!r.ok) {
    const t = await getT();
    return (
      <section className="card">
        <h1 className="text-2xl font-bold">{t("exam.title")}</h1>
        <p className="text-sm text-muted">{t("exam.not_found")}</p>
      </section>
    );
  }
  return <ExamRunner paper={r.data} listHref={await subjectHrefOf("exam", r.data.sitting.subjectId)} />;
}
