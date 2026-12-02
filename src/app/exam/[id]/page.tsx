import { requireUser } from "@/contexts/access/server";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "모의고사" };

// ME-T3 뼈대. 응시 화면(한 문제씩·OMR·카운트다운)은 T7·T8 에서 채운다.
export default async function ExamSittingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireUser(`/exam/${id}`);
  const t = await getT();
  return (
    <section className="card">
      <h1 className="text-2xl font-bold">{t("exam.title")}</h1>
      <p className="text-muted text-sm">{t("common.loading")}</p>
    </section>
  );
}
