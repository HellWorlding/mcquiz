/** 업로드 입구 상한 (UG11). 파일 20MB. 쪽·글자·시간 상한은 안전 추출(knowledge)이 적용한다 */
export const UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
/** 멀티파트 머리·필드가 차지하는 여유. 본문 전체 상한 = 파일 상한 + 여유 */
export const UPLOAD_ENVELOPE_BYTES = 256 * 1024;

export type ContentLength = { kind: "missing" } | { kind: "invalid" } | { kind: "ok"; bytes: number };

/** content-length 헤더 해석. 숫자가 아니거나 음수·소수·안전 정수 밖이면 invalid, 없으면 missing */
export function parseContentLength(header: string | null): ContentLength {
  if (header === null) return { kind: "missing" };
  if (!/^\d{1,15}$/.test(header.trim())) return { kind: "invalid" };
  return { kind: "ok", bytes: Number(header.trim()) };
}

export const bodyCeiling = (maxFileBytes: number = UPLOAD_MAX_BYTES): number => maxFileBytes + UPLOAD_ENVELOPE_BYTES;
