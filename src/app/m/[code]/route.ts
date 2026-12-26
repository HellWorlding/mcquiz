import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/shared/env";
import { AUDIENCE_COOKIE, parseGroupCodes } from "@/shared/analytics";

/**
 * 기기 구분 표시: /m/<코드> 를 한 번 열면 그 브라우저에 구분(me·near) 쿠키를 남기고 첫 화면으로 보낸다.
 * /m/reset 은 표시를 지운다. 모르는 코드는 아무것도 하지 않고 첫 화면으로 보낸다(코드가 맞는지 알려 주지 않는다).
 * 방문 통계에서 내 기기·주변 사람 기기를 다른 사람과 나눠 보려는 용도다. 권한과는 상관없다.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const res = NextResponse.redirect(new URL("/", req.url));
  res.headers.set("Cache-Control", "no-store");
  if (code === "reset") {
    res.cookies.delete(AUDIENCE_COOKIE);
    return res;
  }
  const label = parseGroupCodes(env.gaGroupCodes).get(code);
  if (label) res.cookies.set(AUDIENCE_COOKIE, label, { path: "/", maxAge: 60 * 60 * 24 * 400, sameSite: "lax", secure: true, httpOnly: true });
  return res;
}
