import { describe, expect, it } from "vitest";
import { adminFlag, authCookieName, isPrefetchRequest, prefetchSessionState, sessionCookieExpiresAt, userFromClaims } from "./auth-session";

const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });
const cookies = (c: Record<string, string>) => ({
  get: (n: string) => (n in c ? { value: c[n] } : undefined),
  getAll: () => Object.keys(c).map((name) => ({ name })),
});
const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const NAME = "sb-abc-auth-token";
const session = (expiresAt: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ access_token: "a.b.c", refresh_token: "r", expires_at: expiresAt, user: { email: "가상@x" }, ...extra });

describe("userFromClaims", () => {
  it("sub 를 id 로, email 을 그대로 쓴다", () => {
    expect(userFromClaims({ sub: "u-1", email: "u@x", role: "authenticated" })).toEqual({ id: "u-1", email: "u@x" });
  });
  it("email 이 없으면 빈 문자열", () => {
    expect(userFromClaims({ sub: "u-1" })).toEqual({ id: "u-1", email: "" });
  });
  it("클레임이 없거나 sub 가 없으면 비로그인", () => {
    expect(userFromClaims(null)).toBeNull();
    expect(userFromClaims(undefined)).toBeNull();
    expect(userFromClaims({ email: "u@x" })).toBeNull();
    expect(userFromClaims({ sub: "" })).toBeNull();
    expect(userFromClaims({ sub: 3 })).toBeNull();
  });
});

describe("isPrefetchRequest", () => {
  it("Next 라우터 미리 불러오기 헤더", () => {
    expect(isPrefetchRequest(headers({ "next-router-prefetch": "1" }))).toBe(true);
    expect(isPrefetchRequest(headers({ "next-router-segment-prefetch": "/_tree" }))).toBe(true);
  });
  it("브라우저 미리 불러오기 헤더", () => {
    expect(isPrefetchRequest(headers({ purpose: "prefetch" }))).toBe(true);
    expect(isPrefetchRequest(headers({ "sec-purpose": "prefetch" }))).toBe(true);
    expect(isPrefetchRequest(headers({ "sec-purpose": "prefetch;prerender" }))).toBe(true);
  });
  it("실제 이동·RSC 이동·서버 액션은 미리 불러오기가 아니다", () => {
    expect(isPrefetchRequest(headers({}))).toBe(false);
    expect(isPrefetchRequest(headers({ rsc: "1" }))).toBe(false);
    expect(isPrefetchRequest(headers({ "next-action": "abc" }))).toBe(false);
    expect(isPrefetchRequest(headers({ "sec-purpose": "prerender" }))).toBe(false);
  });
});

describe("authCookieName", () => {
  it("프로젝트 주소의 첫 마디로 만든다", () => {
    expect(authCookieName("https://abc.supabase.co")).toBe("sb-abc-auth-token");
    expect(authCookieName("http://127.0.0.1:54321")).toBe("sb-127-auth-token");
  });
  it("주소가 잘못되면 null", () => {
    expect(authCookieName("")).toBeNull();
  });
});

describe("sessionCookieExpiresAt", () => {
  it("쿠키가 없으면 null", () => {
    expect(sessionCookieExpiresAt(cookies({}), NAME)).toBeNull();
  });
  it("base64 형식 한 덩어리", () => {
    expect(sessionCookieExpiresAt(cookies({ [NAME]: "base64-" + b64url(session(1000)) }), NAME)).toBe(1000);
  });
  it("조각(.0 .1)으로 나뉜 쿠키를 이어 읽는다", () => {
    const v = "base64-" + b64url(session(2000, { pad: "x".repeat(50) }));
    const cut = Math.floor(v.length / 2);
    expect(sessionCookieExpiresAt(cookies({ [`${NAME}.0`]: v.slice(0, cut), [`${NAME}.1`]: v.slice(cut) }), NAME)).toBe(2000);
  });
  it("예전 JSON 그대로 형식", () => {
    expect(sessionCookieExpiresAt(cookies({ [NAME]: session(3000) }), NAME)).toBe(3000);
  });
  it("읽을 수 없으면 0 (만료로 취급)", () => {
    expect(sessionCookieExpiresAt(cookies({ [NAME]: "base64-!!!" }), NAME)).toBe(0);
    expect(sessionCookieExpiresAt(cookies({ [NAME]: JSON.stringify({ expires_at: 5 }) }), NAME)).toBe(0);
  });
  it("다른 이름의 쿠키(code-verifier 등)는 보지 않는다", () => {
    expect(sessionCookieExpiresAt(cookies({ [`${NAME}-code-verifier`]: "x" }), NAME)).toBeNull();
  });
});

describe("prefetchSessionState", () => {
  const now = 10_000;
  it("세션 쿠키가 없으면 none (비로그인, Auth 호출 없음)", () => {
    expect(prefetchSessionState(cookies({}), NAME, now)).toBe("none");
  });
  it("토큰이 여유 있게 남았으면 fresh (Auth 호출 없음)", () => {
    expect(prefetchSessionState(cookies({ [NAME]: "base64-" + b64url(session(now + 3000)) }), NAME, now)).toBe("fresh");
  });
  it("곧 만료되거나 만료된 토큰은 stale (proxy 가 평소처럼 갱신)", () => {
    expect(prefetchSessionState(cookies({ [NAME]: "base64-" + b64url(session(now + 120)) }), NAME, now)).toBe("stale");
    expect(prefetchSessionState(cookies({ [NAME]: "base64-" + b64url(session(now - 1)) }), NAME, now)).toBe("stale");
    expect(prefetchSessionState(cookies({ [NAME]: "garbage" }), NAME, now)).toBe("stale");
  });
  it("쿠키 이름을 모르면 stale (평소 경로)", () => {
    expect(prefetchSessionState(cookies({}), null, now)).toBe("stale");
  });
  it("정확한 이름은 없지만 세션 쿠키 모양이 있으면 stale (이름 규칙이 어긋나도 비로그인으로 보지 않는다)", () => {
    expect(prefetchSessionState(cookies({ "sb-other-auth-token": "base64-" + b64url(session(now + 3000)) }), NAME, now)).toBe("stale");
    expect(prefetchSessionState(cookies({ "sb-other-auth-token.0": "x" }), NAME, now)).toBe("stale");
  });
  it("code-verifier 같은 다른 쿠키만 있으면 none", () => {
    expect(prefetchSessionState(cookies({ [`${NAME}-code-verifier`]: "x", theme: "dark" }), NAME, now)).toBe("none");
  });
});

describe("adminFlag", () => {
  it("프로필까지 읽은 사용자의 isAdmin 만 믿는다", () => {
    expect(adminFlag({ id: "u", email: "", displayName: null, isAdmin: true, aiLimit: null })).toBe(true);
    expect(adminFlag({ id: "u", email: "", displayName: null, isAdmin: false, aiLimit: null })).toBe(false);
  });
  it("토큰 사용자·게스트는 관리자가 아니다 (닫힌 쪽)", () => {
    expect(adminFlag({ id: "u", email: "" })).toBe(false);
    expect(adminFlag(null)).toBe(false);
  });
});
