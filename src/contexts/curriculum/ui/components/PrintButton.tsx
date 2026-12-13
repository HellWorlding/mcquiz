"use client";
import { useT } from "@/shared/i18n/client";

/** 브라우저 인쇄 창을 연다 (거기서 "PDF 로 저장"). 서버 PDF 생성은 하지 않는다 */
export function PrintButton() {
  const t = useT();
  return (
    <button type="button" className="btn-primary" onClick={() => window.print()}>
      {t("print.button")}
    </button>
  );
}
