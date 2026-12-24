import { redirect } from "next/navigation";
import { listCategories, listSubjects, listUnits } from "@/contexts/catalog/ui/loaders";
import { getCurrentUser } from "@/contexts/access/server";
import { loadHiddenItems } from "@/contexts/learning/ui/loaders";
import { HiddenItemsView, type HiddenRow } from "@/contexts/learning/ui/components/HiddenItemsView";
import { getT } from "@/shared/i18n/server";

/** 숨긴 항목 (D-053): 내가 숨긴 대분류·과목·단원 목록과 "다시 보이기". 로그인 사용자만 */
export default async function HiddenItemsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=%2Flearn%2Fhidden");
  const items = await loadHiddenItems();
  if (!items) {
    const t = await getT();
    return <p role="alert" className="card text-bad">{t("learn.load_failed")}</p>;
  }
  const [categories, subjects] = await Promise.all([listCategories(), listSubjects()]);
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
  // 단원은 어느 과목 것인지 모르므로, 숨긴 단원이 있을 때만 과목별 단원 목록에서 이름을 찾는다
  const unitInfo = new Map<string, { title: string; subject: string }>();
  if (items.some((i) => i.kind === "unit")) {
    const lists = await Promise.all(subjects.map(async (s) => ({ s, units: await listUnits(s.id).catch(() => []) })));
    for (const { s, units } of lists) for (const u of units) unitInfo.set(u.id, { title: u.title, subject: s.name });
  }
  const order = { category: 0, subject: 1, unit: 2 } as const;
  const rows: HiddenRow[] = items
    .map((i): HiddenRow =>
      i.kind === "category"
        ? { kind: "category", targetId: i.targetId, label: catName.get(i.targetId) ?? null }
        : i.kind === "subject"
          ? { kind: "subject", targetId: i.targetId, label: subjectName.get(i.targetId) ?? null }
          : { kind: "unit", targetId: i.targetId, label: unitInfo.get(i.targetId)?.title ?? null, context: unitInfo.get(i.targetId)?.subject ?? null },
    )
    .sort((a, b) => order[a.kind] - order[b.kind]);
  return <HiddenItemsView rows={rows} />;
}
