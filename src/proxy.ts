import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authCookieName, isPrefetchRequest, prefetchSessionState, userFromClaims } from "@/contexts/access";

const PROTECTED_PREFIXES = ["/subjects", "/learn", "/quiz", "/exam", "/saved", "/weak", "/admin", "/collections", "/account", "/chat", "/notes", "/board", "/sources", "/oauth", "/authoring"];

const CANONICAL_HOST = process.env.NEXT_PUBLIC_CANONICAL_HOST || "mcquiz.site";

export async function proxy(request: NextRequest) {
  // 예전 주소(*.vercel.app)나 www 로 들어오면 대표 도메인의 같은 경로로 보낸다
  const host = request.headers.get("host") ?? "";
  if (host && host !== CANONICAL_HOST && (host.endsWith(".vercel.app") || host === `www.${CANONICAL_HOST}`)) {
    const url = request.nextUrl.clone();
    url.protocol = "https:";
    url.host = CANONICAL_HOST;
    url.port = "";
    return NextResponse.redirect(url, 308);
  }

  let response = NextResponse.next({ request });
  let loggedIn: boolean;

  // <Link> 미리 불러오기: Auth 호출 없이 쿠키만 보고 지나간다. 갱신은 실제로 이동할 때 한다.
  // 단 접근 토큰이 곧 만료되면 평소처럼 갱신한다 — 미루면 서버 컴포넌트가 일회용 갱신 토큰을 쓰고도 새 쿠키를 저장하지 못한다
  const prefetch = isPrefetchRequest(request.headers)
    ? prefetchSessionState(request.cookies, authCookieName(process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""), Math.floor(Date.now() / 1000))
    : "stale";
  if (prefetch !== "stale") {
    loggedIn = prefetch === "fresh";
  } else {
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet, headers) {
            cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
            response = NextResponse.next({ request });
            cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
            // 세션 쿠키를 담은 응답은 CDN 이 캐시하지 않게 (@supabase/ssr 안내)
            Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value));
          },
        },
      },
    );
    // 세션 갱신 + 토큰 서명 검사. 토큰이 곧 만료되면 갱신해 쿠키에 쓰고, 서명은 공개키(JWKS, 메모리 캐시)로 검사한다 — Auth 서버 왕복 없음
    // 검사가 실패하면(네트워크·JWKS 오류 등) 비로그인으로 본다 — 보호 경로는 /login 으로 보낸다
    try {
      const { data } = await supabase.auth.getClaims();
      loggedIn = userFromClaims(data?.claims) !== null;
    } catch {
      loggedIn = false;
    }
  }

  const { pathname } = request.nextUrl;
  const guestAccess = (process.env.PUBLIC_GUEST_ACCESS ?? "true").toLowerCase() === "true";
  const isProtected = PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
  const guestAllowed = guestAccess && !["/admin", "/exam", "/saved", "/weak", "/account", "/chat", "/notes", "/board", "/sources", "/oauth", "/authoring"].some((p) => pathname.startsWith(p));

  if (!loggedIn && isProtected && !guestAllowed) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname + request.nextUrl.search);
    return redirectKeepingCookies(url, response);
  }
  if (loggedIn && (pathname === "/login" || pathname === "/signup")) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return redirectKeepingCookies(url, response);
  }
  return response;
}

/** 갱신한 세션 쿠키·캐시 헤더를 돌려보내기 응답에도 싣는다 (갱신 토큰은 한 번만 쓸 수 있어 버리면 다음 요청이 로그아웃된다) */
function redirectKeepingCookies(url: URL, from: NextResponse): NextResponse {
  const res = NextResponse.redirect(url);
  from.cookies.getAll().forEach((c) => res.cookies.set(c));
  for (const key of ["cache-control", "expires", "pragma"]) {
    const v = from.headers.get(key);
    if (v) res.headers.set(key, v);
  }
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)"],
};
