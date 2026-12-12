"use client";
import Link from "next/link";
import type { Subject } from "@/contexts/catalog";
import { useT } from "@/shared/i18n/client";

/** 과목 시작 화면(문제 풀기·모의고사) 머리: 과목 이름, AI에게 묻기, 저장된 문항 */
export function StartHeader({ subject }: { subject: Pick<Subject, "id" | "name"> }) {
  const t = useT();
  return (
    <div className="flex items-center justify-between gap-2">
      <h1 className="min-w-0 break-keep break-anywhere text-2xl font-bold">{subject.name}</h1>
      <div className="flex shrink-0 gap-1">
        <Link href={`/chat?subject=${subject.id}`} target="_blank" rel="noopener" className="btn-ghost btn-sm">
          {t("start.ask_ai")}
        </Link>
        <Link href={`/saved?subject=${subject.id}`} className="btn-ghost btn-sm">
          {t("start.saved_link")}
        </Link>
      </div>
    </div>
  );
}
