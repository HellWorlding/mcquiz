"use client";
import { useEffect, useState } from "react";
import { useT } from "@/shared/i18n/client";
import { loadAllImages } from "../print-images";

const pageImages = () => Array.from(document.images);

/** 브라우저 인쇄 창을 연다 (거기서 "PDF 로 저장"). 서버 PDF 생성은 하지 않는다. 화면 밖의 지연 로딩 그림은 인쇄 전에 모두 불러온다 */
export function PrintButton() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  // 단추로 인쇄하지 않고 브라우저 메뉴(Ctrl+P)로 인쇄해도 그림이 빠지지 않게, 화면이 열리면 바로 불러 둔다
  useEffect(() => {
    void loadAllImages(pageImages());
  }, []);
  const print = async () => {
    setBusy(true);
    await loadAllImages(pageImages());
    setBusy(false);
    window.print();
  };
  return (
    <button type="button" className="btn-primary" disabled={busy} onClick={() => void print()}>
      {t("print.button")}
    </button>
  );
}
