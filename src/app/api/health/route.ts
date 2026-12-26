/**
 * 깨워 두기용 상태 확인 (2026-12-26 결정: GitHub Actions keep-warm 이 5분마다 불러 서버 함수가 잠들지 않게 한다).
 * HEAD 는 App Router 가 GET 으로 처리한다. 감시 주소는 대표 도메인(https://mcquiz.site)이어야 한다 — 다른 호스트는 프록시가 308 로 돌린다.
 * DB·인증·외부 호출을 하지 않고 "ok" 만 돌려준다. 캐시하지 않아 매번 함수가 실행된다.
 */
export const dynamic = "force-dynamic";

export function GET() {
  return new Response("ok", { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
