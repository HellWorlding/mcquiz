/**
 * 깨워 두기용 상태 확인 (2026-12-26 결정: 외부 무료 감시 서비스가 5분마다 불러 서버 함수가 잠들지 않게 한다).
 * DB·인증·외부 호출을 하지 않고 "ok" 만 돌려준다. 캐시하지 않아 매번 함수가 실행된다.
 */
export const dynamic = "force-dynamic";

export function GET() {
  return new Response("ok", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export function HEAD() {
  return new Response(null, { headers: { "Cache-Control": "no-store" } });
}
