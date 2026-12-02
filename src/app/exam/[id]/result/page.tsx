import { requireUser } from "@/contexts/access/server";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "모의고사 결과" };

// ME-T3 뼈대. 결과 화면(점수·다시 볼 문항·맞은 문항)은 T9 에서 채운다.
export default async function ExamResultPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireUser(`/exam/${id}/result`);
  const t = await getT();
  return (
    <section className="card">
      <h1 className="text-2xl font-bold">{t("exam.result.title")}</h1>
      <p className="text-muted text-sm">{t("common.loading")}</p>
    </section>
  );
}
