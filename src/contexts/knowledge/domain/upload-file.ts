/** 사용자 업로드 파일 판별·정제 규칙 (UG10·UG11). 순수 함수 — 파일을 읽지 않고 판정 결과만 받는다. */

export const UPLOAD_LIMITS = {
  maxBytes: 20 * 1024 * 1024,
  maxPages: 200,
  maxChars: 2_000_000,
  maxExtractMs: 30_000,
} as const;

export type UploadKind = "pdf" | "md" | "txt" | "html";

export type UploadRejectCode =
  | "empty"
  | "too_large"
  | "unsupported"
  | "extension_mismatch"
  | "too_many_pages"
  | "too_many_chars";

/** 내용 판별 결과. pdf=매직 바이트 PDF, binary=그 밖의 매직 바이트(실행 파일·압축 등) 또는 텍스트 아님, text=텍스트 */
export type DetectedContent = "pdf" | "binary" | "text" | "html";

export type UploadProbe = {
  /** 원 파일 이름의 확장자 (점 없이, 없으면 "") */
  extension: string;
  content: DetectedContent;
  bytes: number;
  /** 추출 뒤에만 알 수 있다. 아직 모르면 undefined */
  pages?: number;
  chars?: number;
};

export type UploadVerdict = { ok: true; kind: UploadKind } | { ok: false; code: UploadRejectCode };

const EXT_KIND: Record<string, UploadKind> = {
  pdf: "pdf",
  md: "md",
  markdown: "md",
  txt: "txt",
  html: "html",
  htm: "html",
};

export function extensionKind(ext: string): UploadKind | null {
  return EXT_KIND[ext.trim().replace(/^\./, "").toLowerCase()] ?? null;
}

/** 본문을 읽는 도중에도 쓰는 바이트 상한 판단 */
export function exceedsByteLimit(bytes: number, max: number = UPLOAD_LIMITS.maxBytes): boolean {
  return bytes > max;
}

export function judgeUpload(p: UploadProbe, limits = UPLOAD_LIMITS): UploadVerdict {
  const no = (code: UploadRejectCode): UploadVerdict => ({ ok: false, code });
  if (p.bytes <= 0) return no("empty");
  if (p.bytes > limits.maxBytes) return no("too_large");
  if (p.content === "binary") return no("unsupported");
  const kind = extensionKind(p.extension);
  if (!kind) return no("unsupported");
  // 확장자가 아니라 내용이 종류를 정한다: 어긋나면 거부
  const okMatch =
    kind === "pdf" ? p.content === "pdf" : kind === "html" ? p.content === "html" : p.content === "text" || p.content === "html";
  if (!okMatch) return no("extension_mismatch");
  if (p.pages !== undefined && p.pages > limits.maxPages) return no("too_many_pages");
  if (p.chars !== undefined && p.chars > limits.maxChars) return no("too_many_chars");
  return { ok: true, kind };
}

export const UPLOAD_REJECT_MESSAGE: Record<UploadRejectCode, string> = {
  empty: "빈 파일이에요.",
  too_large: "파일이 너무 커요(최대 20MB).",
  unsupported: "지원하지 않는 파일이에요(pdf·md·txt·html).",
  extension_mismatch: "지원하지 않는 파일이에요(pdf·md·txt·html).",
  too_many_pages: "쪽이 너무 많아요(최대 200).",
  too_many_chars: "글이 너무 길어요(최대 200만 자).",
};

// 제어 문자(탭·줄바꿈 제외), 방향 제어(bidi), 제로폭 문자
const STRIP =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F؜​-‏‪-‮⁠⁦-⁩﻿]/g;

/** 텍스트 정제: 줄바꿈 통일 → NFC → 제어·bidi·제로폭 제거. 탭·줄바꿈은 유지한다. */
export function sanitizeText(input: string): { text: string; removed: number } {
  const unified = input.replace(/\r\n?/g, "\n").normalize("NFC");
  let removed = 0;
  const text = unified.replace(STRIP, () => {
    removed++;
    return "";
  });
  return { text, removed };
}
