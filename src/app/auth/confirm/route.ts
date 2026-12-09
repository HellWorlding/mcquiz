import { NextResponse } from "next/server";
import { isOtpType, resolveNext } from "@/contexts/access";
import { sessionDb } from "@/shared/db/server";

/** 메일 링크(token_hash) 확인 → 세션. 요청한 브라우저가 아니어도 된다(PKCE verifier 불필요). */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  if (tokenHash && isOtpType(type)) {
    const next = resolveNext(type, searchParams.get("next"), searchParams.get("redirect_to"), origin);
    const db = await sessionDb();
    const { error } = await db.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) return NextResponse.redirect(`${origin}${next}`);
  }
  return NextResponse.redirect(`${origin}/login?error=link`);
}
