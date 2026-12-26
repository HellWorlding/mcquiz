/**
 * 요청의 로그인 상태를 읽는 순수 함수 (2026-12-26 결정 "토큰을 바로 검사하는 방식").
 * proxy 와 세션 조립이 쓴다. 네트워크·쿠키 저장소에 손대지 않는다.
 */
import type { CurrentUser, UserId } from "./user";

/** 토큰(JWT) 클레임에서 읽은 로그인 사용자. 프로필(관리자 여부·이름)은 DB 에서 따로 읽는다 */
export type AuthUser = { id: UserId; email: string };

/** 검증된 토큰 클레임 → 앱의 사용자 모양 (id = sub). sub 가 없으면 로그인하지 않은 것으로 본다 */
export function userFromClaims(claims: unknown): AuthUser | null {
  if (!claims || typeof claims !== "object") return null;
  const { sub, email } = claims as { sub?: unknown; email?: unknown };
  if (typeof sub !== "string" || sub === "") return null;
  return { id: sub, email: typeof email === "string" ? email : "" };
}

/**
 * 사용자 값에 실린 관리자 표시. 프로필까지 읽은 CurrentUser 만 isAdmin 을 갖는다 — 토큰 사용자(AuthUser)는 false(닫힌 쪽).
 * deps 조립이 관리자 판단 함수를 따로 받지 못했을 때의 기본값으로 쓴다.
 */
export function adminFlag(user: AuthUser | CurrentUser | null): boolean {
  return !!user && "isAdmin" in user && user.isAdmin === true;
}

type HeaderReader = { get(name: string): string | null };

/**
 * <Link> 미리 불러오기 요청인지. Next 라우터는 `next-router-prefetch`(조각 미리 불러오기는 `next-router-segment-prefetch` 도),
 * 브라우저의 링크 미리 불러오기는 `purpose: prefetch` 또는 `sec-purpose: prefetch[;prerender]` 를 붙인다.
 * Chrome 사전 렌더(`prefetch;prerender`)는 활성화 때 새 요청이 없어 "실제 이동 때 갱신" 이 일어나지 않지만,
 * 토큰이 5분 넘게 남았을 때만 갱신을 건너뛰므로(prefetchSessionState) 문제가 되지 않는다.
 */
export function isPrefetchRequest(headers: HeaderReader): boolean {
  if (headers.get("next-router-prefetch")) return true;
  if (headers.get("next-router-segment-prefetch")) return true;
  if ((headers.get("purpose") ?? "").toLowerCase() === "prefetch") return true;
  return (headers.get("sec-purpose") ?? "")
    .toLowerCase()
    .split(/[;,]/)
    .some((p) => p.trim() === "prefetch");
}

/** supabase-js 의 기본 세션 쿠키 이름: sb-<프로젝트 주소 첫 마디>-auth-token */
export function authCookieName(supabaseUrl: string): string | null {
  try {
    return `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`;
  } catch {
    return null;
  }
}

type CookieReader = { get(name: string): { value: string } | undefined };
type CookieJar = CookieReader & { getAll(): { name: string }[] };

/** @supabase/ssr 의 세션 쿠키 모양(sb-<무엇>-auth-token, 조각이면 .0 .1 …). code-verifier 같은 다른 쿠키는 아니다 */
const SESSION_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

const BASE64_PREFIX = "base64-";

/**
 * 세션 쿠키(@supabase/ssr 형식: 이름 그대로 또는 .0 .1 … 조각, 값은 "base64-"+base64url(JSON) 또는 JSON)에서
 * 접근 토큰 만료 시각(초)을 읽는다. 서명은 검사하지 않는다 — 갱신을 미뤄도 되는지 판단하는 데만 쓴다.
 * 세션 쿠키가 없으면 null, 쿠키는 있는데 읽을 수 없으면 0(= 이미 만료로 취급).
 */
export function sessionCookieExpiresAt(cookies: CookieReader, name: string): number | null {
  const raw = combineChunks(cookies, name);
  if (raw === null) return null;
  try {
    const json = raw.startsWith(BASE64_PREFIX) ? decodeBase64Url(raw.slice(BASE64_PREFIX.length)) : raw;
    const session = JSON.parse(json) as { expires_at?: unknown; access_token?: unknown };
    if (typeof session?.access_token !== "string" || typeof session.expires_at !== "number") return 0;
    return session.expires_at;
  } catch {
    return 0;
  }
}

/**
 * 미리 불러오기에서 Auth 호출 없이 지나가도 되는지. 세션 쿠키가 없으면(비로그인) 지나가고,
 * 있으면 접근 토큰이 marginSec 보다 오래 남았을 때만 지나간다. 곧 만료되는 토큰은 proxy 가 평소처럼 갱신해야 한다 —
 * 그러지 않으면 서버 컴포넌트가 갱신하면서 일회용 갱신 토큰을 쓰고도 새 쿠키를 저장하지 못한다.
 * 쿠키 이름은 @supabase/ssr 의 규칙을 흉내 낸 것이라, 정확한 이름은 없는데 세션 쿠키 모양(sb-*-auth-token)이 있으면
 * 이름이 어긋난 것으로 보고 stale(평소 경로)로 돌린다 — 로그인 사용자를 비로그인으로 판정하지 않게.
 */
export function prefetchSessionState(
  cookies: CookieJar,
  name: string | null,
  nowSec: number,
  marginSec = 300,
): "none" | "fresh" | "stale" {
  if (!name) return "stale";
  const exp = sessionCookieExpiresAt(cookies, name);
  if (exp === null) return cookies.getAll().some((c) => SESSION_COOKIE.test(c.name)) ? "stale" : "none";
  return exp - nowSec > marginSec ? "fresh" : "stale";
}

function combineChunks(cookies: CookieReader, name: string): string | null {
  const whole = cookies.get(name)?.value;
  if (whole) return whole;
  let out = "";
  for (let i = 0; ; i++) {
    const chunk = cookies.get(`${name}.${i}`)?.value;
    if (!chunk) break;
    out += chunk;
  }
  return out === "" ? null : out;
}

function decodeBase64Url(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
