import { NextResponse } from "next/server";
import { isOtpType, resolveNext, safeNext } from "@/contexts/access";
import { sessionDb } from "@/shared/db/server";

/** 메일 링크(token_hash) 확인 → 세션. 요청한 브라우저가 아니어도 된다(PKCE verifier 불필요). */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  if (tokenHash && isOtpType(type)) {
    const next = resolveNext(type, searchParams.get("next"), rawRedirectTo(request.url), origin);
    const db = await sessionDb();
    const { error } = await db.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) return NextResponse.redirect(`${origin}${next}`);
  }
  // PKCE code (같은 브라우저에서 요청했을 때만 성공. verifier 쿠키 필요)
  const code = searchParams.get("code");
  if (code) {
    const db = await sessionDb();
    const { error } = await db.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}${safeNext(searchParams.get("next"), "/")}`);
  }
  // 실패: 로그인돼 있으면 /login 은 proxy 가 / 로 돌리며 쿼리를 지우므로 홈에서 안내한다
  const db = await sessionDb();
  const { data } = await db.auth.getClaims();
  return NextResponse.redirect(`${origin}${data?.claims?.sub ? "/?error=link" : "/login?error=link"}`);
}

/** 원문 쿼리에서 redirect_to= 뒤 전체(안쪽 & 포함). 없으면 null */
function rawRedirectTo(url: string): string | null {
  const i = url.indexOf("redirect_to=");
  return i < 0 ? null : url.slice(i + "redirect_to=".length);
}
