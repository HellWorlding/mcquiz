import type { FileSniffer, PdfOpenResult, PdfReader, SafeExtractDeps } from "../application/safe-extract";

/** file-type(ESM 전용)은 처음 쓸 때 불러온다 */
export const fileSniffer: FileSniffer = {
  async sniff(bytes) {
    const { fileTypeFromBuffer } = await import("file-type");
    const found = await fileTypeFromBuffer(bytes);
    return found ? { mime: found.mime } : null;
  },
};

/**
 * pdf-parse 는 취소 신호를 받지 않는다. 그래서 쪽 하나씩 읽고(partial), 쪽 사이에서 상한을 확인하며,
 * 시간이 넘으면 close()(= PDFParse.destroy → 작업자 정리)로 진행 중 읽기를 끊는다.
 */
export const pdfReader: PdfReader = {
  async open(bytes): Promise<PdfOpenResult> {
    const { PDFParse } = await import("pdf-parse");
    // 호출자의 버퍼를 파서가 가져가 비우지 않도록 사본을 쓴다
    const parser = new PDFParse({ data: bytes.slice() });
    try {
      const info = await parser.getInfo();
      return {
        kind: "ok",
        doc: {
          pageCount: info.total,
          async readPage(n) {
            const r = await parser.getText({ partial: [n] });
            return r.pages?.[0]?.text ?? r.text ?? "";
          },
          close: () => parser.destroy(),
        },
      };
    } catch (e) {
      await parser.destroy().catch(() => undefined);
      return { kind: (e as { name?: string })?.name === "PasswordException" ? "encrypted" : "broken" };
    }
  },
};

export const safeExtractDeps: SafeExtractDeps = { sniffer: fileSniffer, pdf: pdfReader };
