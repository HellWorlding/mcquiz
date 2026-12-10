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
 * 워커 스레드 안에서 pdf-parse 를 돌린다(pdf-worker.cjs). pdf-parse 는 취소를 지원하지 않고 pdfjs 가 같은 스레드에서 도므로,
 * open·getInfo·쪽 읽기·destroy 전부를 워커에 넣고 바깥에서 마감이 지나면 terminate 한다.
 * 파일은 new URL(…, import.meta.url) 로 가리켜 배포 파일 추적이 보게 한다.
 */
const PDF_WORKER = new URL("./pdf-worker.cjs", import.meta.url);

export const pdfExtractor: PdfExtractor = {
  async extract(bytes, opts): Promise<PdfExtractResult> {
    // 호출자의 버퍼는 건드리지 않도록 사본을 넘긴다
    const copy = bytes.slice().buffer as ArrayBuffer;
    const out = await runInWorker<PdfExtractResult>(PDF_WORKER, { bytes: copy, maxPages: opts.maxPages, maxChars: opts.maxChars }, [copy], opts.deadlineMs);
    if (out.kind === "done") return out.value;
    return out.kind === "timeout" ? { kind: "timeout" } : { kind: "broken" };
  },
};

export const safeExtractDeps: SafeExtractDeps = { sniffer: fileSniffer, pdf: pdfExtractor };
