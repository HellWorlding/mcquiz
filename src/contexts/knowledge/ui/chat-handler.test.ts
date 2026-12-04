import { describe, expect, it } from "vitest";
import { makeFakeDeps, member } from "../application/fakes.test-util";
import type { KnowledgeDeps } from "../application/ports";
import { makeChatHandler } from "./chat-handler";

const URL_ = "http://app.test/api/chat";
const body = { subjectId: "S", questionId: null, messages: [{ role: "user", content: "왜?" }] };

function setup(deps: KnowledgeDeps) {
  const tasks: (() => Promise<unknown>)[] = [];
  const handle = makeChatHandler({ deps: async () => deps, lang: async () => "ko", after: (t) => void tasks.push(t) });
  return { handle, settle: () => Promise.all(tasks.map((t) => t())) };
}
const post = (b: unknown, init: { headers?: Record<string, string>; signal?: AbortSignal } = {}) =>
  new Request(URL_, { method: "POST", body: typeof b === "string" ? b : JSON.stringify(b), headers: { "content-type": "application/json", ...init.headers }, signal: init.signal });
const lines = async (res: Response) => (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));

describe("makeChatHandler (/api/chat)", () => {
  it("잘못된 본문은 400 JSON", async () => {
    const { handle } = setup(makeFakeDeps(member, { chat: () => "" }).deps);
    for (const b of ["{깨짐", { x: 1 }]) {
      const res = await handle(post(b));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ type: "error", message: expect.stringContaining("잘못된 요청") });
    }
  });

  it("다른 출처는 403, 같은 출처·Origin 없음은 통과", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "답" });
    const { handle } = setup(deps);
    const res = await handle(post(body, { headers: { origin: "https://evil.test" } }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ type: "error", message: "허용되지 않은 출처입니다." });
    expect(st.logs).toHaveLength(0);
    expect((await handle(post(body, { headers: { origin: "http://app.test" } }))).status).toBe(200);
    expect((await handle(post(body)))).toHaveProperty("status", 200);
    // 개발 서버처럼 req.url 호스트와 Host 헤더가 다르면 헤더를 따른다
    expect((await handle(post(body, { headers: { origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" } }))).status).toBe(200);
    expect((await handle(post(body, { headers: { origin: "https://evil.test", "x-forwarded-host": "app.test" } }))).status).toBe(403);
    expect((await handle(post(body, { headers: { origin: "null" } }))).status).toBe(403);
  });

  it("정상: ndjson 으로 delta 2줄 + done, 기록 1건", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: async function* () { yield "**가"; yield "나**"; } });
    const { handle, settle } = setup(deps);
    const res = await handle(post(body));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const out = await lines(res);
    expect(out).toEqual([{ type: "delta", text: "**가" }, { type: "delta", text: "나**" }, expect.objectContaining({ type: "done", answer: "'가나'", quota: expect.objectContaining({ used: 1 }) })]);
    await settle();
    expect(st.logs).toHaveLength(1);
  });

  it("AI 꺼짐은 200 에 error 한 줄", async () => {
    const { handle } = setup(makeFakeDeps(member).deps);
    const res = await handle(post(body));
    expect(res.status).toBe(200);
    expect(await lines(res)).toEqual([{ type: "error", message: expect.stringContaining("AI 기능이 꺼져") }]);
  });

  it("요청이 끊기면 모델을 끊고 부분 답 1건 기록, after 가 기록을 기다린다", async () => {
    let modelSignal: AbortSignal | undefined;
    const { deps, st } = makeFakeDeps(member, { chat: () => "" });
    deps.chatModel = {
      complete: async () => "",
      stream: (input) => {
        modelSignal = input.signal;
        return (async function* () {
          yield "앞부분";
          await new Promise(() => undefined); // signal 을 무시하고 멈춘 모델이어도 끊겨야 한다
        })();
      },
    };
    const { handle, settle } = setup(deps);
    const ac = new AbortController();
    const res = await handle(post(body, { signal: ac.signal }));
    const reader = res.body!.getReader();
    const first = JSON.parse(new TextDecoder().decode((await reader.read()).value).trim());
    expect(first).toEqual({ type: "delta", text: "앞부분" });
    ac.abort();
    await reader.cancel();
    await settle();
    expect(modelSignal?.aborted).toBe(true);
    expect(st.logs.map((l) => l.answer)).toEqual(["앞부분"]);
  });
});
