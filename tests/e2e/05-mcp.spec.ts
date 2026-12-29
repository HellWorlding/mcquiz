import { expect, test, type APIRequestContext } from "@playwright/test";
import { SERVER_VERSION, TOOL_NAMES } from "@/contexts/integration";
import { USER_EMAIL } from "./env";
import { accessToken, EVIDENCE_WORD, seed } from "./seed";

type RpcResponse = { jsonrpc: "2.0"; id: number; result?: Record<string, unknown>; error?: { code: number; message: string } };

/** Streamable HTTP 응답: JSON 이거나 SSE(`data: {...}`) 다. 둘 다 읽는다 */
function parseRpc(body: string): RpcResponse {
  const t = body.trim();
  if (t.startsWith("{")) return JSON.parse(t) as RpcResponse;
  const lines = t.split(/\r?\n/).filter((l) => l.startsWith("data:"));
  if (!lines.length) throw new Error(`MCP 응답을 읽지 못함: ${t.slice(0, 200)}`);
  return JSON.parse(lines[lines.length - 1].slice(5).trim()) as RpcResponse;
}

let rpcId = 0;
async function rpc(request: APIRequestContext, token: string, method: string, params: Record<string, unknown> = {}, session?: string) {
  const res = await request.post("/api/mcp", {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(session ? { "mcp-session-id": session } : {}),
    },
    data: { jsonrpc: "2.0", id: ++rpcId, method, params },
  });
  expect(res.status(), await res.text()).toBe(200);
  return { body: parseRpc(await res.text()), session: res.headers()["mcp-session-id"] };
}

/** tools/call 결과의 첫 text 를 JSON 으로 */
function toolJson(r: RpcResponse): unknown {
  const content = (r.result?.content ?? []) as { type: string; text: string }[];
  expect(r.result?.isError, content[0]?.text).toBeFalsy();
  return JSON.parse(content[0].text);
}

test.describe("5. MCP 2.0", () => {
  test("토큰 없이는 401", async ({ request }) => {
    const res = await request.post("/api/mcp", { headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    expect(res.status()).toBe(401);
  });

  test("initialize → tools/list 15개 → list_subjects(서버 정보) → search_sources(keyword)", async ({ request }) => {
    const s = seed();
    const token = await accessToken(USER_EMAIL);

    const init = await rpc(request, token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } });
    expect(init.body.error).toBeUndefined();
    expect((init.body.result?.serverInfo as { version?: string })?.version).toBe(SERVER_VERSION);
    const session = init.session;

    const list = await rpc(request, token, "tools/list", {}, session);
    const tools = (list.body.result?.tools ?? []) as { name: string; description?: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }[];
    expect(tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    // 낡은 도구 목록 알림: 모든 설명 끝에 도구 판
    expect(tools.filter((t) => !t.description?.endsWith(`(도구 판 ${SERVER_VERSION})`)).map((t) => t.name)).toEqual([]);
    // T-050: 프로토콜 응답에 힌트가 실린다 — 읽기 11개만 readOnlyHint, import_questions·import_content 만 destructiveHint
    expect(tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name)).toEqual(TOOL_NAMES.filter((n) => !["import_questions", "create_subject", "grant_member", "import_content"].includes(n)));
    expect(tools.filter((t) => t.annotations?.destructiveHint === true).map((t) => t.name)).toEqual(["import_questions", "import_content"]);
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["list_subjects", "search_sources", "get_source", "import_questions"]));

    const called = await rpc(request, token, "tools/call", { name: "list_subjects", arguments: {} }, session);
    // 모든 응답 끝에 판 한 줄이 따로 붙는다 (첫 content 는 JSON 그대로)
    expect((called.body.result?.content as { text: string }[]).at(-1)?.text).toBe(`server_version: ${SERVER_VERSION}`);
    const subjects = toolJson(called.body) as { server_version: string; tool_count: number; tool_names: string[]; subjects: { id: string }[] };
    // M7: 서버 정보의 도구 수·이름 = 실제 tools/list
    expect(subjects).toMatchObject({ server_version: SERVER_VERSION, tool_count: tools.length, tool_names: tools.map((t) => t.name) });
    const text = JSON.stringify(subjects.subjects);
    expect(text).toContain(s.publicSubject.id);
    expect(text).not.toContain(s.restrictedSubject.id);

    const found = toolJson((await rpc(request, token, "tools/call", { name: "search_sources", arguments: { subject_id: s.publicSubject.id, query: EVIDENCE_WORD } }, session)).body) as {
      mode: string;
      results: { source_id: string }[];
    };
    expect(found.mode).toBe("keyword");
    expect(found.results.length).toBeGreaterThan(0);
    expect(found.results[0].source_id).toBe(s.sourceId);
  });
});
