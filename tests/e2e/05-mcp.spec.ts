import { expect, test, type APIRequestContext } from "@playwright/test";
import { SERVER_RULES, SERVER_VERSION, SERVER_VERSION_LINE, TOOL_NAMES, TOOL_SURFACE } from "@/contexts/integration";
import { USER_EMAIL } from "./env";
import { accessToken, EVIDENCE_WORD, seed, serviceDb } from "./seed";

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
    // 낡은 도구 목록 알림: 모든 설명 끝에 도구 판 (= tool_surface, 규칙만 바뀐 판에서는 server_version 과 다르다)
    expect(tools.filter((t) => !t.description?.endsWith(`(도구 판 ${TOOL_SURFACE})`)).map((t) => t.name)).toEqual([]);
    // T-050: 프로토콜 응답에 힌트가 실린다 — 읽기 11개만 readOnlyHint, import_questions·import_content 만 destructiveHint
    expect(tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name)).toEqual(TOOL_NAMES.filter((n) => !["import_questions", "create_subject", "grant_member", "import_content"].includes(n)));
    expect(tools.filter((t) => t.annotations?.destructiveHint === true).map((t) => t.name)).toEqual(["import_questions", "import_content"]);
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["list_subjects", "search_sources", "get_source", "import_questions"]));

    const called = await rpc(request, token, "tools/call", { name: "list_subjects", arguments: {} }, session);
    // 모든 응답 끝에 스스로 설명하는 판 한 줄이 따로 붙는다 (첫 content 는 JSON 그대로)
    expect((called.body.result?.content as { text: string }[]).at(-1)?.text).toBe(SERVER_VERSION_LINE);
    const subjects = toolJson(called.body) as { server_version: string; tool_surface: string; tool_count: number; tool_names: string[]; rules: string[]; subjects: { id: string }[] };
    // M7: 서버 정보의 도구 수·이름 = 실제 tools/list, 지금 규칙(rules)도 함께 (Q-37)
    expect(subjects).toMatchObject({ server_version: SERVER_VERSION, tool_surface: TOOL_SURFACE, tool_count: tools.length, tool_names: tools.map((t) => t.name), rules: [...SERVER_RULES] });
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

  test("비멤버의 list_subjects: 제한 과목만 든 대분류도, 섞인 대분류의 제한 과목도 글자 하나 나오지 않는다 (RLS)", async ({ request }) => {
    const s = seed();
    const cat = serviceDb().schema("catalog");
    const tag = Date.now().toString(36);
    const restricted = (await cat.from("subjects").select("slug").eq("id", s.restrictedSubject.id).single()).data;
    const made: string[] = [];
    const mk = async (name: string, slug: string) => {
      const { data, error } = await cat.from("categories").insert({ name, slug }).select("id").single();
      if (error) throw new Error(error.message);
      made.push(data.id);
      return data.id;
    };
    const move = async (subjectId: string, categoryId: string | null) => {
      const r = await cat.from("subjects").update({ category_id: categoryId }).eq("id", subjectId);
      if (r.error) throw new Error(r.error.message);
    };
    const token = await accessToken(USER_EMAIL);
    const subjectsText = async () => {
      const init = await rpc(request, token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } });
      const r = (await rpc(request, token, "tools/call", { name: "list_subjects", arguments: {} }, init.session)).body;
      toolJson(r); // 오류가 아니다
      return (r.result?.content as { text: string }[]).map((c) => c.text).join("\n");
    };
    const hidden = [s.restrictedSubject.id, s.restrictedSubject.name, ...(restricted?.slug ? [restricted.slug] : [])];
    try {
      // (i) 제한 과목만 든 대분류: 이름·키워드가 응답 어디에도 없다
      const onlyName = `__e2e_제한만_${tag}`;
      const onlySlug = `e2e-only-${tag}`;
      await move(s.restrictedSubject.id, await mk(onlyName, onlySlug));
      const t1 = await subjectsText();
      for (const w of [onlyName, onlySlug, ...hidden]) expect(t1).not.toContain(w);

      // (ii) 공개·제한 과목이 섞인 대분류: 공개 과목의 대분류는 보이되 제한 형제의 id·이름·키워드는 없다
      const mixedName = `__e2e_섞임_${tag}`;
      const mixedSlug = `e2e-mixed-${tag}`;
      const mixed = await mk(mixedName, mixedSlug);
      await move(s.publicSubject.id, mixed);
      await move(s.restrictedSubject.id, mixed);
      const t2 = await subjectsText();
      expect(t2).toContain(mixedSlug);
      for (const w of hidden) expect(t2).not.toContain(w);
    } finally {
      await move(s.publicSubject.id, null);
      await move(s.restrictedSubject.id, null);
      for (const id of made) await cat.from("categories").delete().eq("id", id);
    }
  });
});
