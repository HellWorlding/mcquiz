/** 사용자 업로드 파일 판별·정제 규칙 (UG10·UG11). 순수 함수 — 파일을 읽지 않고 판정 결과만 받는다. */

export const UPLOAD_LIMITS = {
  maxBytes: 4 * 1024 * 1024, // D-047: Vercel 함수 본문 한도(4.5MB) 안쪽
  maxPages: 200,
  maxChars: 2_000_000,
  maxExtractMs: 30_000,
  /** 한 줄 길이 상한(글자). 넘으면 강제 줄바꿈 (PRD 11b.7 겹 6 에 수치 없음 → 2만 자) */
  maxLineChars: 20_000,
} as const;

export type UploadKind = "pdf" | "md" | "txt" | "html";

export type UploadRejectCode =
  | "invalid_input"
  | "empty"
  | "too_large"
  | "unsupported"
  | "extension_mismatch"
  | "too_many_pages"
  | "too_many_chars"
  | "encrypted"
  | "no_text_layer"
  | "timeout"
  | "unsupported_encoding";

/**
 * 내용 판별 결과. pdf=매직 바이트 PDF, binary=그 밖의 매직 바이트(실행 파일·압축 등) 또는 텍스트 아님,
 * text=텍스트, html=텍스트이면서 html 로 보임.
 * md/txt 에 html 내용이 와도 허용하는 이유: 마크다운은 html 조각을 포함할 수 있고 텍스트로만 추출하기 때문.
 * html 판별 기준은 classifyTextBytes 가 좁게 정한다(<!doctype html·<html·<body).
 */
export type DetectedContent = "pdf" | "binary" | "text" | "html";

/**
 * pre_extract: 추출 전(크기·종류만 판단). pages·chars 가 아직 없으니 쪽·글자 상한은 검사하지 않는다.
 *   이 단계의 통과는 최종 허용이 아니다 — 추출 뒤 반드시 post_extract 로 재판정해야 한다(조각 29).
 * post_extract: 추출 뒤. chars 필수, pdf 는 pages 도 필수(없으면 invalid_input).
 */
export type UploadStage = "pre_extract" | "post_extract";

export type UploadProbe = {
  stage: UploadStage;
  /** 원 파일 이름의 확장자 (점 없이, 없으면 "") */
  extension: string;
  content: DetectedContent;
  bytes: number;
  pages?: number;
  chars?: number;
  /** pdf 가 암호화되어 있음 (열어 본 결과) */
  encrypted?: boolean;
  /** 추출에 걸린 시간(ms). post_extract 에서 상한을 넘으면 결과를 버린다 */
  elapsedMs?: number;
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
  const key = ext.trim().replace(/^\./, "").toLowerCase();
  return Object.hasOwn(EXT_KIND, key) ? EXT_KIND[key] : null;
}

/** 본문을 읽는 도중에도 쓰는 바이트 상한 판단 */
export function exceedsByteLimit(bytes: number, max: number = UPLOAD_LIMITS.maxBytes): boolean {
  return bytes > max;
}

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

export type UploadLimits = { [K in keyof typeof UPLOAD_LIMITS]: number };

export function judgeUpload(p: UploadProbe, limits: UploadLimits = UPLOAD_LIMITS): UploadVerdict {
  const no = (code: UploadRejectCode): UploadVerdict => ({ ok: false, code });
  if (!isCount(p.bytes)) return no("invalid_input");
  if (p.pages !== undefined && !isCount(p.pages)) return no("invalid_input");
  if (p.elapsedMs !== undefined && (typeof p.elapsedMs !== "number" || !Number.isFinite(p.elapsedMs) || p.elapsedMs < 0)) return no("invalid_input");
  if (p.chars !== undefined && !isCount(p.chars)) return no("invalid_input");
  if (p.bytes === 0) return no("empty");
  if (p.bytes > limits.maxBytes) return no("too_large");
  if (p.content === "binary") return no("unsupported");
  const kind = extensionKind(p.extension);
  if (!kind) return no("unsupported");
  // 확장자가 아니라 내용이 종류를 정한다: 어긋나면 거부
  const okMatch =
    kind === "pdf" ? p.content === "pdf" : kind === "html" ? p.content === "html" : p.content === "text" || p.content === "html";
  if (!okMatch) return no("extension_mismatch");
  if (p.encrypted) return no("encrypted");
  if (p.stage === "post_extract") {
    if (p.chars === undefined || (kind === "pdf" && p.pages === undefined)) return no("invalid_input");
  }
  if (p.pages !== undefined && p.pages > limits.maxPages) return no("too_many_pages");
  if (p.elapsedMs !== undefined && p.elapsedMs > limits.maxExtractMs) return no("timeout");
  if (p.chars !== undefined && p.chars > limits.maxChars) return no("too_many_chars");
  // 글자가 하나도 없음: pdf 는 텍스트 층 없음(스캔본), 그 밖은 빈 글
  if (p.stage === "post_extract" && p.chars === 0) return no(kind === "pdf" ? "no_text_layer" : "empty");
  return { ok: true, kind };
}

export const UPLOAD_REJECT_MESSAGE: Record<UploadRejectCode, string> = {
  invalid_input: "파일을 확인할 수 없어요.",
  empty: "빈 파일이에요.",
  too_large: "파일이 너무 커요(최대 4MB).",
  unsupported: "지원하지 않는 파일이에요(pdf·md·txt·html).",
  extension_mismatch: "지원하지 않는 파일이에요(pdf·md·txt·html).",
  too_many_pages: "쪽이 너무 많아요(최대 200).",
  too_many_chars: "글이 너무 길어요(최대 200만 자).",
  encrypted: "암호가 걸린 PDF 는 읽을 수 없어요.",
  no_text_layer: "글자를 읽을 수 없는 PDF 예요(스캔본은 아직 안 돼요).",
  timeout: "읽는 데 너무 오래 걸려요.",
  unsupported_encoding: "UTF-8 텍스트 파일만 읽을 수 있어요(메모장·편집기에서 UTF-8 로 저장해 다시 올려 주세요).",
};

// 줄 구분으로 취급해 \n 으로 바꾸는 것: CR·VT·FF·NEL·LS·PS
const LINE_BREAKS = /\r\n|[\r\u000B\u000C\u0085\u2028\u2029]/g;

// 제거: 제어 문자(탭·\n 제외), bidi, 제로폭(200C/200D 는 이모지 ZWJ 라 남김), 보이지 않는 서식·채움 문자, 태그 문자, 변형 선택자
const STRIP =
  /[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFC\uFFFE\uFFFF\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

function wrapLongLines(text: string, max: number): string {
  return text
    .split("\n")
    .map((line) => {
      if (line.length <= max) return line;
      const cps = Array.from(line);
      if (cps.length <= max) return line;
      const parts: string[] = [];
      for (let i = 0; i < cps.length; i += max) parts.push(cps.slice(i, i + max).join(""));
      return parts.join("\n");
    })
    .join("\n");
}

/** 텍스트 정제: 줄바꿈 통일 → 짝 없는 서로게이트 교체 → 제거 → NFC → 긴 줄 강제 줄바꿈. 탭·줄바꿈은 유지한다. removed=제거한 글자 수 */
export function sanitizeText(input: string, maxLineChars: number = UPLOAD_LIMITS.maxLineChars): { text: string; removed: number } {
  const max = Number.isInteger(maxLineChars) && maxLineChars > 0 ? maxLineChars : UPLOAD_LIMITS.maxLineChars;
  const unified = input.replace(LINE_BREAKS, "\n").toWellFormed();
  let removed = 0;
  const stripped = unified.replace(STRIP, () => {
    removed++;
    return "";
  });
  return { text: wrapLongLines(stripped.normalize("NFC"), max), removed };
}

// ── 텍스트류 내용 판별 (조각 29) ────────────────────────────────────────────

const CONTROL_CHARS = /[\u0000-\u0008\u000E-\u001F\u007F]/g;
const HTML_MARK = /<!doctype\s+html|<html[\s>]|<body[\s>]/i;
/** 제어 문자가 이 비율을 넘으면 텍스트가 아니다 */
const MAX_CONTROL_RATIO = 0.01;
const HTML_SCAN_CHARS = 8192;

/**
 * 매직 바이트로 걸러지지 않은 바이트를 텍스트류로 분류한다.
 * binary: UTF-8 이 아님·NUL 포함·제어 문자 비율 초과·svg/xml 문서. html: 앞부분에 <!doctype html·<html·<body 가 있음. 그 밖은 text.
 */
export function classifyTextBytes(bytes: Uint8Array): { content: "text" | "html" | "binary"; text: string; notUtf8: boolean } {
  const bad = (notUtf8: boolean) => ({ content: "binary", text: "", notUtf8 }) as const;
  // UTF-16 BOM: 글이지만 UTF-8 이 아니다
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) return bad(true);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // CP949·EUC-KR·UTF-16(BOM 없음) 등
    return bad(true);
  }
  if (text.includes("\u0000")) {
    // BOM 없는 UTF-16 은 NUL 이 아주 많다(영문 절반). 그 밖의 NUL 은 그냥 바이너리
    let nul = 0;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0) nul++;
    return bad(nul / bytes.length > 0.3);
  }
  const controls = text.match(CONTROL_CHARS)?.length ?? 0;
  if (text.length > 0 && controls / text.length > MAX_CONTROL_RATIO) return bad(false);
  const head = text.slice(0, HTML_SCAN_CHARS);
  const lead = head.replace(/^\uFEFF/, "").trimStart();
  if (/^<svg[\s>]/i.test(lead)) return bad(false);
  const isHtml = HTML_MARK.test(head);
  if (/^<\?xml/i.test(lead) && !isHtml && /<svg[\s>]/i.test(head)) return bad(false);
  return { content: isHtml ? "html" : "text", text, notUtf8: false };
}
