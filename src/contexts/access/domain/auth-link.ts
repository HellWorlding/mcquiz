/** 메일 링크(token_hash 확인)에서 쓰는 순수 검사 */
export const OTP_TYPES = ["recovery", "magiclink", "signup", "email", "email_change"] as const;
export type OtpType = (typeof OTP_TYPES)[number];

export function isOtpType(v: unknown): v is OtpType {
  return typeof v === "string" && (OTP_TYPES as readonly string[]).includes(v);
}

const UNSAFE = /[\u0000-\u001f\u007f\\]/;

/** 같은 사이트 경로만 허용한다(제어문자·탭·개행·역슬래시·퍼센트 인코딩된 것 포함). 아니면 fallback. */
export function safeNext(next: unknown, fallback = "/"): string {
  if (typeof next !== "string") return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return fallback;
  }
  for (const v of [next, decoded]) {
    if (!v.startsWith("/") || v.startsWith("//") || UNSAFE.test(v)) return fallback;
  }
  try {
    if (new URL(next, "http://x").origin !== "http://x") return fallback;
  } catch {
    return fallback;
  }
  return next;
}

export const RECOVER_TYPES = ["recovery", "magiclink", "signup", "invite", "email_change"] as const;
export function isRecoverType(v: unknown): boolean {
  return typeof v === "string" && (RECOVER_TYPES as readonly string[]).includes(v);
}

/**
 * 확인 링크 뒤에 갈 경로. next 가 우선, 없으면 redirect_to(같은 origin 이면 그 안의 next 쿼리),
 * 그것도 없으면 type 별 기본값(recovery → /account?reset=1, 그 외 /).
 */
export function resolveNext(type: OtpType, next: string | null, redirectTo: string | null, origin: string): string {
  const fallback = type === "recovery" ? "/account?reset=1" : "/";
  if (next) return safeNext(next, fallback);
  if (redirectTo) {
    try {
      // redirectTo 는 원문(인코딩된 채) 쿼리 값. 안쪽에 & 가 있어도 잘리지 않게 next= 뒤 전체를 취한다.
      const u = new URL(decodeURIComponent(redirectTo));
      if (u.origin === origin) {
        const m = /[?&]next=(.*)$/.exec(u.search);
        let inner = m ? m[1] : "";
        if (inner && !inner.startsWith("/")) inner = decodeURIComponent(inner); // 두 번 인코딩된 경우
        return safeNext(inner, fallback);
      }
    } catch {
      /* 무시 */
    }
  }
  return fallback;
}

export type AuthHash =
  | { kind: "session"; accessToken: string; refreshToken: string; type: string }
  | { kind: "error" }
  | { kind: "none" };

/** implicit flow 메일 링크가 돌아올 때 URL 해시(#access_token=…&refresh_token=…&type=recovery)를 읽는다. */
export function parseAuthHash(hash: string): AuthHash {
  const p = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  if (p.get("error") || p.get("error_description") || p.get("error_code")) return { kind: "error" };
  const accessToken = p.get("access_token");
  const refreshToken = p.get("refresh_token");
  if (!accessToken || !refreshToken) return { kind: "none" };
  if (!isRecoverType(p.get("type"))) return { kind: "error" };
  return { kind: "session", accessToken, refreshToken, type: p.get("type") as string };
}

/** /auth/recover 가 세션을 만든 뒤 갈 곳. next 가 우선, 없으면 recovery → /account?reset=1, 그 외 / */
export function recoverDestination(type: string, next: string | null): string {
  return safeNext(next, type === "recovery" ? "/account?reset=1" : "/");
}
