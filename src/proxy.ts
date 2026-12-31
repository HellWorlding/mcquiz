import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authCookieName, isPrefetchRequest, prefetchSessionState, userFromClaims } from "@/contexts/access";
import { isBadQuizSessionPath, oldQuizSessionTarget } from "@/contexts/learning/ui/quiz-address";
import { ADDRESS_DECISION_HEADER, ADDRESS_DECISION_PATH, MISSING_PATH, isDocumentRequest, leaveToPage, oldFormOf, selfOrigin, type OldAddressDecision } from "@/app/learn/_address/old-form";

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

  // 옛 주소 판정 처리기를 proxy 자신이 부른 요청: 바깥 요청이 이미 세션을 갱신해 쿠키를 넘겼다 — 여기서 다시 갱신하지 않는다(갱신 토큰은 한 번만 쓸 수 있다)
  if (request.nextUrl.pathname === ADDRESS_DECISION_PATH && request.headers.get(ADDRESS_DECISION_HEADER) === "1") return NextResponse.next();

  let response = NextResponse.next({ request });
  let loggedIn: boolean;
  // 세션 갱신·검사가 실패했는가(세션 쿠키가 있는데). 그러면 옛 주소 판정을 묻지 않는다 — 처리기가 일회용 갱신 토큰을 대신 써 버리고
  // 그 새 쿠키를 proxy 가 버리면 다음 요청에서 로그아웃된다
  let sessionTrouble = false;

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
    const hasSession = () => {
      const name = authCookieName(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
      return request.cookies.getAll().some((c) => c.name === name || c.name.startsWith(`${name}.`));
    };
    try {
      const { data, error } = await supabase.auth.getClaims();
      loggedIn = userFromClaims(data?.claims) !== null;
      sessionTrouble = !!error && hasSession();
    } catch {
      loggedIn = false;
      sessionTrouble = hasSession();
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
  // 옛 이어 풀기 주소 /quiz?session=<id> → 308 /quiz/<id> (주소 4/4, 다른 쿼리 유지). 글자 바꾸기라 묻지 않는다.
  // 문서 요청만 — 화면 이동 중의 RSC 요청은 /quiz 화면이 ?session= 을 그대로 읽는다
  const quizDoc = isDocumentRequest(request.method, request.headers);
  const quizTarget = quizDoc ? oldQuizSessionTarget(pathname, request.nextUrl.searchParams) : null;
  if (quizTarget) return redirectKeepingCookies(new URL(quizTarget, request.url), response, 308);
  // /quiz/<uuid 아님> 은 진짜 404 (화면의 notFound() 는 로딩 틀 뒤라 상태가 200 이다)
  if (quizDoc && isBadQuizSessionPath(pathname)) return rewriteKeepingCookies(new URL(MISSING_PATH, request.url), request, response);
  // 옛 주소(주소 2/4): 글자 검사로 옛 모양인 문서 요청만 판정 처리기에 묻고 진짜 308 / 앱의 404(상태 404) 를 준다.
  // 보통 요청은 이 검사(접두어 비교) 말고 하는 일이 없다. 판정이 실패하면 화면 안의 넘김(meta refresh)이 대신한다
  // 로드맵 게스트는 화면이 로그인으로 보낸다(묻지 않는다). 세션이 흔들렸거나 앱 자신의 호스트가 아니면 묻지 않고 화면에 맡긴다
  const old = isDocumentRequest(request.method, request.headers) && !sessionTrouble ? oldFormOf(pathname, request.nextUrl.searchParams) : null;
  const origin = old && !leaveToPage(old, loggedIn) ? selfOrigin(request.nextUrl, CANONICAL_HOST) : null;
  if (old && origin) {
    const decision = await askOldAddress(request, origin);
    if (decision?.action === "redirect") return redirectKeepingCookies(new URL(decision.location, request.url), response, decision.status);
    if (decision?.action === "missing") return rewriteKeepingCookies(new URL(MISSING_PATH, request.url), request, response);
  }
  return response;
}

/** 옛 주소 판정 처리기 호출(앱 자신의 origin 으로만). 갱신한 쿠키를 그대로 실어 같은 사용자로 읽는다. 실패·시간 초과(2초)는 null(화면에 맡긴다) */
async function askOldAddress(request: NextRequest, origin: string): Promise<OldAddressDecision | null> {
  try {
    const url = new URL(ADDRESS_DECISION_PATH, origin);
    url.searchParams.set("u", request.nextUrl.pathname + request.nextUrl.search);
    const res = await fetch(url, {
      headers: { cookie: request.cookies.toString(), [ADDRESS_DECISION_HEADER]: "1" },
      cache: "no-store",
      redirect: "manual",
      // 늦으면 화면 안의 넘김이 대신한다 — 옛 링크를 연 사람이 최악으로 기다리는 시간
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return null;
    return (await res.json()) as OldAddressDecision;
  } catch {
    return null;
  }
}

/** 404 경로로 다시 쓴다(주소창은 그대로) — 앱의 404 화면이 404 상태로 나온다. 갱신한 세션 쿠키·캐시 헤더는 싣는다 */
function rewriteKeepingCookies(url: URL, request: NextRequest, from: NextResponse): NextResponse {
  return keepCookies(NextResponse.rewrite(url, { request }), from);
}

/** 갱신한 세션 쿠키·캐시 헤더를 돌려보내기 응답에도 싣는다 (갱신 토큰은 한 번만 쓸 수 있어 버리면 다음 요청이 로그아웃된다) */
function redirectKeepingCookies(url: URL, from: NextResponse, status?: 307 | 308): NextResponse {
  return keepCookies(NextResponse.redirect(url, status), from);
}

function keepCookies(res: NextResponse, from: NextResponse): NextResponse {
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
