import type { AuthInfo, McpServer } from "@modelcontextprotocol/server";
import type { Result } from "@/shared/result";
import { fail, TOOL_LIST, withServerVersion, type ToolContext, type ToolResult } from "../application/tools";
import { revalidatePublicOverview } from "@/contexts/catalog/server";
import { toolContextFromAuth } from "./make-apis";

/** 도구 호출마다 ToolContext 를 만드는 함수 (기본은 토큰 → 세 컨텍스트 API 조립) */
export type ToolContextFactory = (authInfo: AuthInfo | undefined) => Promise<Result<ToolContext>>;

const TOOL_TIMEOUT_MS = 45_000;

/** 도구 실행 시간을 기록하고, 45초를 넘기거나 예외가 나면 오류 응답으로 바꾼다 (요청이 매달리지 않게) */
async function timed(name: string, fn: () => Promise<ToolResult>): Promise<ToolResult> {
  const t0 = Date.now();
  const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${name} 이(가) 45초를 넘겨 중단했습니다`)), TOOL_TIMEOUT_MS));
  try {
    const r = await Promise.race([fn(), timeout]);
    console.log(`[mcp] tool ${name} ${Date.now() - t0}ms`);
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[mcp] tool ${name} failed ${Date.now() - t0}ms ${msg}`);
    return fail(`오류: ${msg}`);
  }
}

let loggedRegistration = false;

/**
 * MCP 서버에 도구 15개(TOOL_LIST)를 등록한다. v1 의 11개 + create_subject, grant_member, import_content, export_content (종류 kind 는 tools.ts 의 표로 늘린다 — 이름·개수는 그대로). 응답 형식은 v2.
 * 모든 조회는 사용자 토큰 클라이언트로 하므로 RLS 가 그대로 적용된다 (볼 수 없는 과목은 애초에 안 나온다).
 * 프로세스(서버 인스턴스)마다 처음 한 번 `[mcp] tools registered: 15` 을 남긴다 — 런타임 로그에서 배포된 도구 수를 확인하려고 (F7).
 * 도구 처리기가 돌려준 응답(시간 초과·인증 실패 포함) 끝에 판 한 줄(tool_surface · server_version)을 붙인다 — 도구 설명의 도구 판을 tool_surface 와 비교해 낡은 도구 목록을 알아챈다.
 * SDK 가 직접 만드는 프로토콜 오류(입력 검사 실패, 없는 도구 이름)는 처리기를 거치지 않아 이 줄이 붙지 않는다.
 */
export function registerTools(server: McpServer, makeContext: ToolContextFactory = toolContextFromAuth): void {
  if (!loggedRegistration) {
    loggedRegistration = true;
    console.log(`[mcp] tools registered: ${TOOL_LIST.length}`);
  }
  for (const tool of TOOL_LIST) {
    server.registerTool(tool.name, { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations }, async (args, ctx) =>
      withServerVersion(await timed(tool.name, async () => {
        const c = await makeContext(ctx.http?.authInfo);
        if (!c.ok) return fail(c.error);
        const r = await tool.run(c.data, args);
        // 쓰기 도구(문항·레슨·요약 반입, 과목 만들기 등)가 성공하면 공개 읽기 모델 캐시를 비운다 (2026-12-26 결정).
        // 검사(check)만 한 호출도 비우지만 다음 요청 한 번이 새로 읽을 뿐이다
        if (!tool.annotations.readOnlyHint && !r.isError) revalidatePublicOverview();
        return r;
      })),
    );
  }
}
