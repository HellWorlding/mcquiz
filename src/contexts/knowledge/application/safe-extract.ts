/**
 * 사용자 업로드 파일 안전 추출 (사용자 생성 29, PRD 11b.7 겹 3~6).
 * 관리자 등록 경로(TextExtractor)와 별개의 새 경로. 파일은 메모리에서만 다루고 어디에도 저장하지 않는다.
 * 순서: 내용 판별 → pre_extract 판정 → 추출(쪽 단위·누적 글자·시간 상한) → 정제 → post_extract 재판정.
 */
import { htmlToText } from "../domain/chunk";
import {
  UPLOAD_LIMITS,
  UPLOAD_REJECT_MESSAGE,
  classifyTextBytes,
  judgeUpload,
  sanitizeText,
  type DetectedContent,
  type UploadKind,
  type UploadLimits,
  type UploadRejectCode,
} from "../domain/upload-file";

/** 매직 바이트 판별 (file-type). 알아본 종류가 없으면 null */
export type FileSniffer = {
  sniff(bytes: Uint8Array): Promise<{ mime: string } | null>;
};

export type PdfDocument = {
  pageCount: number;
  /** n 은 1부터. 그 쪽의 텍스트 */
  readPage(n: number): Promise<string>;
  /** 진행 중인 읽기를 끊고 자원을 푼다 */
  close(): Promise<void>;
};
export type PdfOpenResult = { kind: "ok"; doc: PdfDocument } | { kind: "encrypted" } | { kind: "broken" };
export type PdfReader = { open(bytes: Uint8Array): Promise<PdfOpenResult> };

export type SafeExtractDeps = {
  sniffer: FileSniffer;
  pdf: PdfReader;
  now?: () => number;
  limits?: UploadLimits;
};

export type SafeExtractInput = { filename: string; bytes: Uint8Array };

export type SafeExtracted = {
  kind: UploadKind;
  text: string;
  /** pdf 만 */
  pages: number | null;
  /** 정제 뒤 글자 수 (쪽 표시 제외) */
  chars: number;
  /** 정제로 지운 글자 수 */
  removed: number;
  elapsedMs: number;
};

/** Result 와 같은 모양에 사유 코드를 더했다(로그·분기용). error 는 사용자 문구 */
export type SafeExtractResult = { ok: true; data: SafeExtracted } | { ok: false; error: string; code: UploadRejectCode };

const fail = (code: UploadRejectCode): SafeExtractResult => ({ ok: false, error: UPLOAD_REJECT_MESSAGE[code], code });

const EXT = /\.([^./\\]*)$/;
const extensionOf = (filename: string) => EXT.exec(filename)?.[1] ?? "";

/** 마감 시각까지만 기다린다. 마감이 지나면 "timeout" */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), Math.max(0, ms));
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function detect(deps: SafeExtractDeps, bytes: Uint8Array): Promise<{ content: DetectedContent; text: string }> {
  const sniffed = await deps.sniffer.sniff(bytes.subarray(0, 4100)).catch(() => null);
  if (sniffed) {
    if (sniffed.mime === "application/pdf") return { content: "pdf", text: "" };
    // 텍스트 계열로 알아본 것은 아래 텍스트 판별에 맡긴다. 그 밖(실행 파일·압축·이미지 등)은 거부 대상
    if (!sniffed.mime.startsWith("text/") && sniffed.mime !== "application/xml") return { content: "binary", text: "" };
  }
  return classifyTextBytes(bytes);
}

export async function safeExtract(deps: SafeExtractDeps, input: SafeExtractInput): Promise<SafeExtractResult> {
  const limits = deps.limits ?? UPLOAD_LIMITS;
  const now = deps.now ?? Date.now;
  const started = now();
  const { bytes } = input;
  const extension = extensionOf(input.filename);

  // 1. 판별 + pre_extract 판정 (크기 상한은 읽기 전에)
  const early = judgeUpload({ stage: "pre_extract", extension, content: "text", bytes: bytes.length }, limits);
  if (!early.ok && (early.code === "empty" || early.code === "too_large" || early.code === "invalid_input")) return fail(early.code);
  const { content, text: decoded } = await detect(deps, bytes);
  const pre = judgeUpload({ stage: "pre_extract", extension, content, bytes: bytes.length }, limits);
  if (!pre.ok) return fail(pre.code);

  let raw: string;
  let pages: number | undefined;
  if (pre.kind === "pdf") {
    const opened = await deps.pdf.open(bytes);
    if (opened.kind === "encrypted") return fail("encrypted");
    if (opened.kind === "broken") return fail("invalid_input");
    const doc = opened.doc;
    try {
      pages = doc.pageCount;
      const tooMany = judgeUpload({ stage: "pre_extract", extension, content, bytes: bytes.length, pages }, limits);
      if (!tooMany.ok) return fail(tooMany.code);
      const parts: string[] = [];
      let total = 0;
      for (let n = 1; n <= doc.pageCount; n++) {
        const remaining = limits.maxExtractMs - (now() - started);
        const got = await withDeadline(doc.readPage(n).catch(() => null), remaining);
        if (got === "timeout") return fail("timeout");
        if (got === null) return fail("invalid_input");
        const pageText = got.trim();
        total += pageText.length;
        // 쪽마다 누적을 확인해 상한을 넘으면 더 읽지 않는다
        if (total > limits.maxChars) return fail("too_many_chars");
        if (pageText) parts.push(`[p.${n}]\n${pageText}`);
      }
      raw = parts.join("\n\n");
    } finally {
      await doc.close().catch(() => undefined);
    }
  } else {
    raw = pre.kind === "html" ? htmlToText(decoded) : decoded;
  }

  // 2. 정제 → post_extract 재판정 (통과가 최종 허용이다)
  const clean = sanitizeText(raw, limits.maxLineChars);
  const chars = clean.text.replace(/\[p\.\d+\]/g, "").trim().length;
  const elapsedMs = now() - started;
  const post = judgeUpload({ stage: "post_extract", extension, content, bytes: bytes.length, pages, chars, elapsedMs }, limits);
  if (!post.ok) return fail(post.code);
  return { ok: true, data: { kind: post.kind, text: clean.text, pages: pages ?? null, chars, removed: clean.removed, elapsedMs } };
}
