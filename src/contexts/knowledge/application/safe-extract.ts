/**
 * 사용자 업로드 파일 안전 추출 (사용자 생성 29, PRD 11b.7 겹 3~6).
 * 관리자 등록 경로(TextExtractor)와 별개의 새 경로. 파일은 메모리에서만 다루고 어디에도 저장하지 않는다.
 * 순서: 내용 판별 → pre_extract 판정 → 추출(쪽 단위·누적 글자·시간 상한) → 정제 → post_extract 재판정.
 */
import { htmlToTextLinear } from "../domain/html-text";
import {
  UPLOAD_LIMITS,
  UPLOAD_REJECT_MESSAGE,
  classifyTextBytes,
  extensionKind,
  judgeUpload,
  sanitizeText,
  type UploadKind,
  type UploadLimits,
  type UploadRejectCode,
} from "../domain/upload-file";

/** 매직 바이트 판별 (file-type). 알아본 종류가 없으면 null */
export type FileSniffer = {
  sniff(bytes: Uint8Array): Promise<{ mime: string } | null>;
};

/**
 * PDF 추출 전체(열기·쪽 수·쪽별 읽기·정리)를 마감 안에 끝내는 포트. 마감이 지나면 구현이 작업을 강제로 끊고 timeout 을 돌려준다
 * (infrastructure 는 별도 스레드에서 돌려 terminate 한다). parts 는 쪽별 텍스트(글자 없는 쪽은 "").
 */
export type PdfExtractResult =
  | { kind: "ok"; pages: number; parts: string[] }
  | { kind: "encrypted" | "broken" | "timeout" | "too_many_chars" }
  | { kind: "too_many_pages"; pages: number };
export type PdfExtractor = {
  extract(bytes: Uint8Array, opts: { maxPages: number; maxChars: number; deadlineMs: number }): Promise<PdfExtractResult>;
};

export type SafeExtractDeps = {
  sniffer: FileSniffer;
  pdf: PdfExtractor;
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

async function detect(deps: SafeExtractDeps, bytes: Uint8Array) {
  // 판별기가 실패하면 거부한다(fail-closed). 호출 쪽 try/catch 가 invalid_input 으로 바꾼다
  const sniffed = await deps.sniffer.sniff(bytes.subarray(0, 4100));
  if (sniffed) {
    if (sniffed.mime === "application/pdf") return { content: "pdf" as const, text: "", notUtf8: false };
    // 텍스트 계열로 알아본 것은 아래 텍스트 판별에 맡긴다. 그 밖(실행 파일·압축·이미지 등)은 거부 대상
    if (!sniffed.mime.startsWith("text/") && sniffed.mime !== "application/xml") return { content: "binary" as const, text: "", notUtf8: false };
  }
  return classifyTextBytes(bytes);
}

export async function safeExtract(deps: SafeExtractDeps, input: SafeExtractInput): Promise<SafeExtractResult> {
  try {
    return await run(deps, input);
  } catch {
    // 어떤 예기치 못한 오류도 예외로 새지 않는다. 내용은 로그에 남기지 않는다
    return fail("invalid_input");
  }
}

async function run(deps: SafeExtractDeps, input: SafeExtractInput): Promise<SafeExtractResult> {
  const limits = deps.limits ?? UPLOAD_LIMITS;
  const now = deps.now ?? Date.now;
  const started = now();
  const { bytes } = input;
  const extension = extensionOf(input.filename);

  // 1. 크기·확장자는 내용을 읽기 전에 거른다
  const early = judgeUpload({ stage: "pre_extract", extension, content: "text", bytes: bytes.length }, limits);
  if (!early.ok && (early.code === "empty" || early.code === "too_large" || early.code === "invalid_input")) return fail(early.code);
  const wanted = extensionKind(extension);
  if (!wanted) return fail("unsupported");

  // 2. 판별 + pre_extract 판정
  const found = await detect(deps, bytes);
  if (found.content === "binary" && found.notUtf8 && wanted !== "pdf") return fail("unsupported_encoding");
  const { content, text: decoded } = found;
  const pre = judgeUpload({ stage: "pre_extract", extension, content, bytes: bytes.length }, limits);
  if (!pre.ok) return fail(pre.code);

  // 3. 추출
  let raw: string;
  let pages: number | undefined;
  if (pre.kind === "pdf") {
    const r = await deps.pdf.extract(bytes, { maxPages: limits.maxPages, maxChars: limits.maxChars, deadlineMs: limits.maxExtractMs - (now() - started) });
    if (r.kind === "ok") {
      pages = r.pages;
      raw = r.parts.map((t, i) => (t ? `[p.${i + 1}]\n${t}` : "")).filter(Boolean).join("\n\n");
    } else if (r.kind === "broken") return fail("invalid_input");
    else return fail(r.kind);
  } else {
    raw = pre.kind === "html" ? htmlToTextLinear(decoded) : decoded;
  }

  // 4. 정제 → post_extract 재판정 (통과가 최종 허용이다)
  const clean = sanitizeText(raw, limits.maxLineChars);
  // 쪽 표지는 PDF 추출이 줄 단독으로 넣은 것만 뺀다. 사용자 본문에 적힌 [p.N] 은 글자 수에 그대로 센다
  const chars = (pre.kind === "pdf" ? clean.text.replace(/^\[p\.\d+\]$/gm, "") : clean.text).trim().length;
  const elapsedMs = now() - started;
  const post = judgeUpload({ stage: "post_extract", extension, content, bytes: bytes.length, pages, chars, elapsedMs }, limits);
  if (!post.ok) return fail(post.code);
  return { ok: true, data: { kind: post.kind, text: clean.text, pages: pages ?? null, chars, removed: clean.removed, elapsedMs } };
}
