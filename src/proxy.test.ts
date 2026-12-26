import { readFileSync } from "node:fs";
import { NextRequest, type NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type CookieToSet = { name: string; value: string; options?: Record<string, unknown> };
type ClientOptions = { cookies: { getAll(): unknown; setAll(c: CookieToSet[], headers?: Record<string, string>): void } };

// @supabase/ssr 가짜: 만든 횟수를 세고, getClaims 가 할 일(쿠키 쓰기·결과·실패)을 테스트마다 정한다
type GetClaims = (opts: ClientOptions) => Promise<{ data: { claims: Record<string, unknown> } | null }>;
const ssr = vi.hoisted(() => ({ created: 0, getClaims: (async () => ({ data: null })) as GetClaims }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, opts: ClientOptions) => {
    ssr.created++;
    return { auth: { getClaims: () => ssr.getClaims(opts) } };
  },
}));

const { proxy } = await import("./proxy");

const NAME = "sb-abc-auth-token";
const NOW = 1_800_000_000;
const sessionCookie = (expiresAt: number) =>
  `${NAME}=base64-${Buffer.from(JSON.stringify({ access_token: "a.b.c", refresh_token: "r", expires_at: expiresAt }), "utf8").toString("base64url")}`;
const PREFETCH = { "next-router-prefetch": "1" };
const loggedInClaims = async () => ({ data: { claims: { sub: "u-1", email: "u@x" } } });

function request(path: string, headers: Record<string, string> = {}, cookie?: string): NextRequest {
  return new NextRequest(`https://mcquiz.site${path}`, { headers: { ...headers, ...(cookie ? { cookie } : {}) } });
}
const location = (res: NextResponse) => {
  const l = res.headers.get("location");
  return l ? new URL(l).pathname + new URL(l).search : null;
};

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("PUBLIC_GUEST_ACCESS", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  ssr.created = 0;
  ssr.getClaims = async () => ({ data: null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("proxy 와 업로드 본문 (D-047)", () => {
  it("proxy 는 요청 본문을 읽지 않는다(업로드 라우트가 본문을 그대로 받는다)", () => {
    const src = readFileSync(new URL("./proxy.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/request\.(body|formData|arrayBuffer|blob|text|json)\b|\.clone\(\)\.(body|formData|arrayBuffer|text|json)/);
  });
  it("Auth 서버 왕복(getUser)을 부르지 않는다", () => {
    const src = readFileSync(new URL("./proxy.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/auth\.getUser\(/);
  });
});

describe("proxy 의 미리 불러오기 (2026-12-26 결정)", () => {
  it("토큰이 여유 있게 남은 미리 불러오기는 Supabase 클라이언트를 만들지 않고 지나간다", async () => {
    const res = await proxy(request("/saved", PREFETCH, sessionCookie(NOW + 3000)));
    expect(ssr.created).toBe(0);
    expect(location(res)).toBeNull();
  });
  it("세션 쿠키가 없는 미리 불러오기는 호출 없이 비로그인으로 보고 /login 으로 보낸다", async () => {
    const res = await proxy(request("/saved", PREFETCH));
    expect(ssr.created).toBe(0);
    expect(location(res)).toBe("/login?next=%2Fsaved");
  });
  it("토큰이 곧 만료되는 미리 불러오기는 평소처럼 갱신한다 (클라이언트 1회)", async () => {
    ssr.getClaims = loggedInClaims;
    const res = await proxy(request("/saved", PREFETCH, sessionCookie(NOW + 60)));
    expect(ssr.created).toBe(1);
    expect(location(res)).toBeNull();
  });
  it("미리 불러오기가 아닌 요청은 토큰이 남아 있어도 서명을 검사한다", async () => {
    ssr.getClaims = loggedInClaims;
    await proxy(request("/saved", {}, sessionCookie(NOW + 3000)));
    expect(ssr.created).toBe(1);
  });
});

describe("proxy 의 돌려보내기", () => {
  it("비로그인으로 보호 경로에 오면 /login?next=… 로 보낸다", async () => {
    const res = await proxy(request("/saved?tab=1"));
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/login");
    expect(to.searchParams.get("next")).toBe("/saved?tab=1");
  });
  it("게스트 허용 경로는 비로그인도 지나간다", async () => {
    const res = await proxy(request("/learn"));
    expect(location(res)).toBeNull();
  });
  it("로그인 상태로 /login 에 오면 / 로 보낸다", async () => {
    ssr.getClaims = loggedInClaims;
    const res = await proxy(request("/login?next=/saved", {}, sessionCookie(NOW + 3000)));
    expect(location(res)).toBe("/");
  });
  it("getClaims 가 실패하면 비로그인으로 처리한다", async () => {
    ssr.getClaims = async () => {
      throw new Error("jwks unreachable");
    };
    const res = await proxy(request("/saved", {}, sessionCookie(NOW + 3000)));
    expect(location(res)).toBe("/login?next=%2Fsaved");
  });
});

describe("proxy 가 갱신한 쿠키·캐시 헤더", () => {
  const NO_STORE = { "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0", Expires: "0", Pragma: "no-cache" };

  it("갱신한 세션 쿠키와 cache-control 을 / 로 보내는 응답에도 싣는다", async () => {
    ssr.getClaims = async (opts) => {
      opts.cookies.setAll([{ name: NAME, value: "base64-new", options: { path: "/" } }], NO_STORE);
      return loggedInClaims();
    };
    const res = await proxy(request("/login", {}, sessionCookie(NOW + 60)));
    expect(location(res)).toBe("/");
    expect(res.cookies.get(NAME)?.value).toBe("base64-new");
    expect(res.headers.get("cache-control")).toBe(NO_STORE["Cache-Control"]);
    expect(res.headers.get("pragma")).toBe("no-cache");
  });
  it("갱신에 실패해 지운 쿠키도 /login 으로 보내는 응답에 싣는다", async () => {
    ssr.getClaims = async (opts) => {
      opts.cookies.setAll([{ name: NAME, value: "", options: { path: "/", maxAge: 0 } }], NO_STORE);
      return { data: null };
    };
    const res = await proxy(request("/saved", {}, sessionCookie(NOW - 10)));
    expect(location(res)).toBe("/login?next=%2Fsaved");
    expect(res.cookies.get(NAME)?.value).toBe("");
    expect(res.headers.get("cache-control")).toBe(NO_STORE["Cache-Control"]);
  });
  it("돌려보내지 않는 응답에도 갱신 쿠키를 싣는다", async () => {
    ssr.getClaims = async (opts) => {
      opts.cookies.setAll([{ name: NAME, value: "base64-new", options: { path: "/" } }], NO_STORE);
      return loggedInClaims();
    };
    const res = await proxy(request("/saved", {}, sessionCookie(NOW + 60)));
    expect(location(res)).toBeNull();
    expect(res.cookies.get(NAME)?.value).toBe("base64-new");
  });
});
