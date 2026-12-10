import { requireUser } from "@/contexts/access/server";
import { MySetsList, loadMySets } from "@/contexts/authoring/ui";
import { getT } from "@/shared/i18n/server";

export const metadata = { title: "내 문항 세트" };

export default async function MySetsPage() {
  await requireUser("/account/sets");
  const t = await getT();
  const r = await loadMySets();
  return (
    <section className="flex flex-col gap-3">
      <h1 className="text-2xl font-bold">{t("authoring.mySets.title")}</h1>
      {r.ok ? <MySetsList subjects={r.data} /> : <p className="card text-warn">{r.error}</p>}
    </section>
  );
}
