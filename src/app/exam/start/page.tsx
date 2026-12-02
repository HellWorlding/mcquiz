import { requireUser } from "@/contexts/access/server";
import { loadExamStart } from "@/contexts/learning/ui/loaders";
import { ExamStart } from "@/contexts/learning/ui/components/ExamStart";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "모의고사" };

export default async function ExamStartPage({ searchParams }: { searchParams: Promise<{ set?: string }> }) {
  const { set } = await searchParams;
  await requireUser(`/exam/start${set ? `?set=${encodeURIComponent(set)}` : ""}`);
  const r = set ? await loadExamStart(set) : null;
  if (!r?.ok) {
    const t = await getT();
    return (
      <section className="card mx-auto flex w-full max-w-2xl flex-col gap-2">
        <h1 className="text-2xl font-bold">{t("exam.title")}</h1>
        <p className="text-muted text-sm">{t("exam.start.not_found")}</p>
      </section>
    );
  }
  // 남은 시간은 서버 시각 기준 (기기 시계가 틀려도 같은 값)
  return <ExamStart view={r.data} serverNow={new Date().toISOString()} />;
}
