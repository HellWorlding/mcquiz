"use client";
import Link from "next/link";
import { useT } from "@/shared/i18n/client";

/** 세트의 모의고사 입구. 시작 전 화면(/exam/start?set=)으로 보낸다 */
export function ExamEntryButton({ setId, className = "btn-secondary btn-sm" }: { setId: string; className?: string }) {
  const t = useT();
  return (
    <Link href={`/exam/start?set=${encodeURIComponent(setId)}`} className={className}>
      {t("exam.title")}
    </Link>
  );
}
