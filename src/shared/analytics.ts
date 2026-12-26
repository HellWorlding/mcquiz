/**
 * 방문 통계(GA4)로 보내는 주소를 다듬는다. 이 파일은 순수 함수만 둔다.
 * - 쿼리·해시는 보내지 않는다(검색어, 토큰, 이메일이 섞일 수 있다).
 * - 페이지 제목은 보내지 않는다. 화면 제목에 과목 이름이 들어가고, 제한 과목 이름은 밖으로 나가면 안 된다.
 * - 인증 콜백·OAuth 같은 경로는 통째로 보내지 않는다.
 */
const SKIP = [/^\/auth(\/|$)/, /^\/oauth(\/|$)/, /^\/api(\/|$)/];

/** GA 로 보낼 경로. 보내지 않을 경로면 null */
export function analyticsPath(pathname: string): string | null {
  const path = (pathname.split(/[?#]/)[0] || "/").replace(/\/{2,}/g, "/");
  if (SKIP.some((re) => re.test(path))) return null;
  return path.length > 1 ? path.replace(/\/$/, "") : "/";
}

/** 운영 배포에서 측정 ID 가 있을 때만 켠다(로컬·CI·미리보기는 보내지 않는다) */
export function analyticsEnabled(measurementId: string, vercelEnv: string | undefined): boolean {
  return /^G-[A-Z0-9]+$/.test(measurementId) && vercelEnv === "production";
}

/** 기기 구분(방문 통계에서 내 기기·주변 사람 기기를 다른 사람과 나눠 본다). 값이 없으면 일반 방문자다 */
export const AUDIENCES = ["me", "near"] as const;
export type Audience = (typeof AUDIENCES)[number];
export const AUDIENCE_COOKIE = "mcq_aud";

const isAudience = (v: string): v is Audience => (AUDIENCES as readonly string[]).includes(v);

/** 쿠키 값 → 기기 구분 (모르는 값은 일반 방문자) */
export function audienceOf(cookieValue: string | undefined): Audience | null {
  return cookieValue && isAudience(cookieValue) ? cookieValue : null;
}

/**
 * 서버 전용 환경변수 GA_GROUP_CODES("코드:me,코드:near") → 코드별 구분.
 * 코드는 추측할 수 없게 16자 이상 [A-Za-z0-9_-] 만 받는다. 형식이 틀린 항목은 버린다. 코드는 브라우저로 내려보내지 않는다.
 */
export function parseGroupCodes(raw: string): Map<string, Audience> {
  const map = new Map<string, Audience>();
  for (const part of raw.split(",")) {
    const fields = part.trim().split(":").map((s) => s.trim());
    if (fields.length !== 2) continue; // "코드:me:extra" 같은 항목은 버린다
    const [code, label] = fields as [string, string];
    if (/^[A-Za-z0-9_-]{16,}$/.test(code) && isAudience(label)) map.set(code, label);
  }
  return map;
}

/** 들어온 곳(referrer)도 쿼리·해시를 떼고 출처+경로만 남긴다. 다른 사이트면 출처만 */
export function analyticsReferrer(referrer: string, origin: string): string {
  try {
    const u = new URL(referrer);
    if (u.origin !== origin) return u.origin;
    const path = analyticsPath(u.pathname);
    return path ? `${u.origin}${path}` : u.origin;
  } catch {
    return "";
  }
}
