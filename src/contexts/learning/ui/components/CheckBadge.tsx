"use client";
import { useT } from "@/shared/i18n/client";

/** 개념 확인 문항(CheckQuestion) 배지. 저장함·통계에서 보통 문항과 구분한다 (D-049) */
export function CheckBadge() {
  const t = useT();
  return <span className="badge shrink-0 border border-accent bg-card text-accent">{t("check.badge")}</span>;
}
