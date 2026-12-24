"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/shared/i18n/client";
import type { HiddenKind } from "../../domain/hidden";
import { hideItemAction } from "../actions";

/**
 * 숨기기 버튼 (D-053): 확인 없이 바로 숨기고 화면을 새로 읽는다. 내 화면에서만 사라지고 기록·저장함은 그대로.
 * 다시 보이게 하는 곳은 "숨긴 항목" 화면. 게스트에게는 이 버튼을 그리지 않는다(부른 쪽이 정한다).
 */
export function HideButton({ kind, targetId, name }: { kind: HiddenKind; targetId: string; name: string }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const hide = () =>
    start(async () => {
      setFailed(false);
      try {
        const r = await hideItemAction({ kind, targetId });
        if (r.ok) router.refresh();
        else setFailed(true);
      } catch {
        setFailed(true);
      }
    });
  return (
    <span className="inline-flex shrink-0 flex-col items-end">
      <button type="button" onClick={hide} disabled={pending} aria-label={t("hide.button_label", { name })} className="rounded-lg border border-border px-2 py-1 text-xs text-muted hover:border-accent hover:text-accent disabled:opacity-50">
        {t("hide.button")}
      </button>
      {failed && (
        <span role="alert" className="text-xs text-bad">
          {t("hide.failed")}
        </span>
      )}
    </span>
  );
}
