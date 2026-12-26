/**
 * 첫 화면 틀 (2026-12-26 결정): 0.3초 안에 화면이 오면 보이지 않는다. 늦으면 제목·네 모드 칸(이름·설명)과 이어서 줄 자리표시.
 * 칸은 누를 수 없다 — 볼 수 있는 내용이 있는지는 진짜 화면이 정한다.
 * 첫 화면만 감싸려고 (home) 묶음에 둔다(app/loading.tsx 는 모든 화면을 감싼다).
 */
import { ModeGrid } from "@/contexts/catalog/ui/components/ModeGrid";
import { getT } from "@/shared/i18n/server";
import { DelayedShell } from "@/app/_ui/DelayedShell";
import { ContinueSkeletonBody } from "./skeletons";

export default async function Loading() {
  const t = await getT();
  return (
    <DelayedShell label={t("common.loading")} className="flex flex-col gap-6">
      {/* 제목·제목 역할은 진짜 화면만 갖는다 (같은 모양의 div) */}
      <div className="text-2xl font-bold">{t("mode.title")}</div>
      <ModeGrid overview={null} pending={<span className="skeleton block h-5 w-14 rounded-full" />} />
      <section className="flex flex-col gap-2">
        <ContinueSkeletonBody title={t("home.continue")} />
      </section>
    </DelayedShell>
  );
}
