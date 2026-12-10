import { requireAdmin } from "@/contexts/access/server";
import { LimitSettingsForm } from "@/contexts/authoring/ui/components/LimitSettingsForm";
import { loadLimitSettings } from "@/contexts/authoring/ui/loaders";

export const metadata = { title: "사용자 생성 한도" };

export default async function LimitsPage() {
  await requireAdmin();
  const r = await loadLimitSettings();
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-2xl font-bold">사용자 생성 한도</h1>
      {r.ok ? <LimitSettingsForm settings={r.data.settings} usage={r.data.usage} /> : <p className="card text-warn">{r.error}</p>}
    </div>
  );
}
