import { metadataCorsOptionsRequestHandler } from "mcp-handler";
import { env } from "@/shared/env";

/**
 * RFC 8414 인가 서버 메타데이터를 **이 도메인에서도** 내준다. 정식 흐름은 보호 자원 메타데이터(../oauth-protected-resource)가
 * 가리키는 Supabase Auth 의 메타데이터를 읽는 것이지만, 일부 클라이언트(ChatGPT 커넥터 등)는 MCP 서버 도메인의
 * `/.well-known/oauth-authorization-server` 를 먼저 찾는다. Supabase 의 응답을 그대로 전달한다 (issuer·endpoint 는 Supabase 주소 그대로).
 * 경로 접미(`/.well-known/oauth-authorization-server/api/mcp`)도 같은 내용이다.
 */
const UPSTREAM = `${env.supabaseUrl}/auth/v1/.well-known/oauth-authorization-server`;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "mcp-protocol-version" };

export async function GET(): Promise<Response> {
  try {
    const r = await fetch(UPSTREAM, { headers: { accept: "application/json" }, next: { revalidate: 3600 } });
    // 200 이어도 JSON 이 아니면(리다이렉트 끝의 HTML 등) 메타데이터로 내보내지 않는다
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("application/json")) return new Response(JSON.stringify({ error: "upstream_unavailable" }), { status: 502, headers: { "content-type": "application/json", ...CORS } });
    const body = await r.text();
    return new Response(body, { status: 200, headers: { "content-type": "application/json", "cache-control": "public, max-age=3600", ...CORS } });
  } catch {
    return new Response(JSON.stringify({ error: "upstream_unavailable" }), { status: 502, headers: { "content-type": "application/json", ...CORS } });
  }
}

export const OPTIONS = metadataCorsOptionsRequestHandler();
