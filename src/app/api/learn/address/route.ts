import { NextResponse, type NextRequest } from "next/server";
import { decideOldForm } from "@/app/learn/_address/old";
import { oldFormOf, type OldAddressDecision } from "@/app/learn/_address/old-form";
import type { SearchParams } from "@/app/learn/_address/decide";

/**
 * 옛 주소 판정 처리기 (주소 2/4). proxy 가 옛 모양(old-form.ts)의 문서 요청에서만 부르고, 판정을 JSON 으로 돌려준다.
 * proxy 는 그 판정으로 진짜 308(또는 307)을 주거나, 404 경로로 다시 써서 앱의 404 화면을 404 상태로 보이거나, 화면에 맡긴다.
 * 읽기는 요청 쿠키의 세션(RLS) 또는 게스트 정의자 함수 — 읽을 수 없는 과목은 없는 주소와 같은 missing 이다.
 * u = 원래 경로 + 쿼리. 옛 모양이 아니면 next.
 */
export async function GET(req: NextRequest): Promise<NextResponse<OldAddressDecision>> {
  const raw = req.nextUrl.searchParams.get("u") ?? "";
  const url = raw.startsWith("/") ? new URL(raw, req.nextUrl.origin) : null;
  const form = url ? oldFormOf(url.pathname, url.searchParams) : null;
  let decision: OldAddressDecision = { action: "next" };
  if (url && form) {
    const sp: SearchParams = {};
    for (const [k, v] of url.searchParams) {
      const cur = sp[k];
      sp[k] = cur === undefined ? v : Array.isArray(cur) ? [...cur, v] : [cur, v];
    }
    decision = await decideOldForm(form, sp).catch((): OldAddressDecision => ({ action: "next" }));
  }
  return NextResponse.json(decision, { headers: { "cache-control": "no-store" } });
}
