import { requireUser } from "@/contexts/access/server";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "모의고사" };

// ME-T3 뼈대. 시작 전 화면(시험 이름·문항 수·시간 조정·시험 시작)은 T6 에서 채운다.
export default async function ExamStartPage({ searchParams }: { searchParams: Promise<{ set?: string }> }) {
  const { set } = await searchParams;
  await requireUser(`/exam/start${set ? `?set=${encodeURIComponent(set)}` : ""}`);
  const t = await getT();
  return (
    <section className="card flex flex-col gap-2">
      <h1 className="text-2xl font-bold">{t("exam.start.heading")}</h1>
      <p className="text-muted text-sm">{set ? t("common.loading") : t("exam.not_found")}</p>
    </section>
  );
}
