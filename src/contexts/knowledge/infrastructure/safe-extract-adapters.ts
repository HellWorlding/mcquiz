import type { FileSniffer, PdfExtractResult, PdfExtractor, SafeExtractDeps } from "../application/safe-extract";
import { runInWorker } from "./run-in-worker";

/** file-type(ESM 전용)은 처음 쓸 때 불러온다. 실패는 던진다(호출 쪽이 거부로 처리: fail-closed) */
export const fileSniffer: FileSniffer = {
  async sniff(bytes) {
    const { fileTypeFromBuffer } = await import("file-type");
    const found = await fileTypeFromBuffer(bytes);
    return found ? { mime: found.mime } : null;
  },
};

/**
 * 워커 스레드 안에서 pdf-parse 를 돌리는 코드. pdf-parse 는 취소를 지원하지 않고 pdfjs 가 같은 스레드에서 도므로,
 * open·getInfo·쪽 읽기·destroy 전부를 워커에 넣고 바깥에서 마감이 지나면 terminate 한다.
 * 쪽 수·쪽당·누적 글자 상한은 워커 안에서 쪽마다 확인해 일찍 멈춘다.
 */
const PDF_WORKER_CODE = `
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  const { PDFParse } = require("pdf-parse");
  const { bytes, maxPages, maxChars } = workerData;
  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  let result = { kind: "broken" };
  try {
    let total;
    try {
      total = (await parser.getInfo()).total;
    } catch (e) {
      result = { kind: e && e.name === "PasswordException" ? "encrypted" : "broken" };
      return;
    }
    if (total > maxPages) { result = { kind: "too_many_pages", pages: total }; return; }
    const parts = [];
    let sum = 0;
    for (let n = 1; n <= total; n++) {
      const r = await parser.getText({ partial: [n] });
      const t = String((r.pages && r.pages.length ? r.pages[0].text : r.text) || "").trim();
      sum += t.length;
      if (sum > maxChars) { result = { kind: "too_many_chars" }; return; }
      parts.push(t);
    }
    result = { kind: "ok", pages: total, parts };
  } catch (e) {
    result = { kind: "broken" };
  } finally {
    await parser.destroy().catch(() => {});
    parentPort.postMessage(result);
  }
})();
`;

export const pdfExtractor: PdfExtractor = {
  async extract(bytes, opts): Promise<PdfExtractResult> {
    // 호출자의 버퍼는 건드리지 않도록 사본을 넘긴다
    const copy = bytes.slice().buffer as ArrayBuffer;
    const out = await runInWorker<PdfExtractResult>(PDF_WORKER_CODE, { bytes: copy, maxPages: opts.maxPages, maxChars: opts.maxChars }, [copy], opts.deadlineMs);
    if (out.kind === "done") return out.value;
    return out.kind === "timeout" ? { kind: "timeout" } : { kind: "broken" };
  },
};

export const safeExtractDeps: SafeExtractDeps = { sniffer: fileSniffer, pdf: pdfExtractor };
