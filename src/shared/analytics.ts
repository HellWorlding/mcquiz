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
