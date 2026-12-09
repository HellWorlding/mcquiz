/** 메일 링크(token_hash 확인)에서 쓰는 순수 검사 */
export const OTP_TYPES = ["recovery", "magiclink", "signup", "email", "email_change"] as const;
export type OtpType = (typeof OTP_TYPES)[number];

export function isOtpType(v: unknown): v is OtpType {
  return typeof v === "string" && (OTP_TYPES as readonly string[]).includes(v);
}

/** 같은 사이트 경로만 허용한다. 아니면 fallback. */
export function safeNext(next: unknown, fallback = "/"): string {
  if (typeof next !== "string") return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  return next;
}
