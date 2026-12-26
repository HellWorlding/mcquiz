/** 모드 목록 틀. 0.3초 안에 내용이 오면 보이지 않고, 늦으면 공개 대분류·과목 이름으로 그린 틀을 보인다 (2026-12-26 결정) */
import { loadModeShell } from "@/contexts/catalog/ui/loaders";
import { ModeListShell } from "@/contexts/catalog/ui/components/ModeListShell";
import { getT } from "@/shared/i18n/server";
import { DelayedShell } from "@/app/_ui/DelayedShell";
import { SHELL_DATA_WAIT_MS, orNullAfter } from "@/app/_ui/nav-timing";

export default async function Loading() {
  const [t, shell] = await Promise.all([getT(), orNullAfter(loadModeShell(), SHELL_DATA_WAIT_MS)]);
  return (
    <DelayedShell label={t("common.loading")}>
      <ModeListShell shell={shell} />
    </DelayedShell>
  );
}
