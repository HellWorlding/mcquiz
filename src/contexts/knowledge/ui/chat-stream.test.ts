import { describe, expect, it } from "vitest";
import { classifyChatResponse, isLatestRequest, nextRequestSeq, parseChatLine, readChatStream } from "./chat-stream";

const enc = new TextEncoder();
const quota = { remaining: 3, limit: 10, windowHours: 12 };
const done = (answer: string) => JSON.stringify({ type: "done", answer, sources: [], quota, mode: "grounded" });

/** 바이트 조각 배열로 스트림을 만들고, cancel 이 불렸는지 기록한다 */
function streamOf(chunks: (string | Uint8Array)[]) {
  const state = { cancelled: false, pulled: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      const next = chunks[state.pulled++];
      if (next === undefined) c.close();
      else c.enqueue(typeof next === "string" ? enc.encode(next) : next);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { reader: stream.getReader(), state };
}

async function run(chunks: (string | Uint8Array)[]) {
  const { reader, state } = streamOf(chunks);
  const deltas: string[] = [];
  const end = await readChatStream(reader, (t) => deltas.push(t));
  return { end, deltas, state };
}

describe("readChatStream", () => {
  it("줄이 조각 경계에서 잘려도 한 번씩 처리한다", async () => {
    const line = JSON.stringify({ type: "delta", text: "안녕" }) + "\n";
    const { end, deltas } = await run([line.slice(0, 7), line.slice(7), done("안녕") + "\n"]);
    expect(deltas).toEqual(["안녕"]);
    expect(end.kind).toBe("done");
  });

  it("한 조각에 여러 줄이 와도 순서대로 처리한다", async () => {
    const lines = ["a", "b", "c"].map((text) => JSON.stringify({ type: "delta", text })).join("\n") + "\n" + done("abc") + "\n";
    const { end, deltas } = await run([lines]);
    expect(deltas).toEqual(["a", "b", "c"]);
    expect(end).toMatchObject({ kind: "done", event: { answer: "abc" } });
  });

  it("마지막 줄에 \\n 이 없어도 처리한다", async () => {
    const { end } = await run([JSON.stringify({ type: "delta", text: "x" }) + "\n" + done("x")]);
    expect(end.kind).toBe("done");
  });

  it("UTF-8 다바이트 글자가 조각 사이에서 잘려도 깨지지 않는다", async () => {
    const bytes = enc.encode(JSON.stringify({ type: "delta", text: "한글" }) + "\n" + done("한글") + "\n");
    const cut = bytes.indexOf(0xed) + 1; // '한' 의 첫 바이트 다음
    const { deltas } = await run([bytes.slice(0, cut), bytes.slice(cut)]);
    expect(deltas).toEqual(["한글"]);
  });

  it("깨진 JSON 줄·모르는 type 은 건너뛰고 계속 받는다", async () => {
    const body = ['{"type":"delta","te', JSON.stringify({ type: "ping" }), JSON.stringify({ type: "delta", text: "ok" }), done("ok")].join("\n");
    const { end, deltas } = await run([body]);
    expect(deltas).toEqual(["ok"]);
    expect(end.kind).toBe("done");
  });

  it("done 뒤의 줄은 무시하고 reader 를 닫는다", async () => {
    const after = JSON.stringify({ type: "delta", text: "뒤" });
    const { end, deltas, state } = await run([done("앞") + "\n" + after + "\n", after + "\n"]);
    expect(deltas).toEqual([]);
    expect(end.kind).toBe("done");
    expect(state.cancelled).toBe(true);
  });

  it("error 는 메시지와 (있으면) quota 를 돌려주고 멈춘다", async () => {
    const { end } = await run([JSON.stringify({ type: "delta", text: "부분" }) + "\n" + JSON.stringify({ type: "error", message: "실패", quota }) + "\n" + done("x")]);
    expect(end).toEqual({ kind: "error", message: "실패", quota });
    const plain = await run([JSON.stringify({ type: "error", message: "한도" })]);
    expect(plain.end).toEqual({ kind: "error", message: "한도" });
  });

  it("done 도 error 도 없이 끝나면 cut", async () => {
    const { end, deltas } = await run([JSON.stringify({ type: "delta", text: "중간" }) + "\n"]);
    expect(deltas).toEqual(["중간"]);
    expect(end).toEqual({ kind: "cut" });
  });
});

describe("parseChatLine", () => {
  it("빈 줄·배열·필드가 틀린 줄은 null", () => {
    expect(parseChatLine("  ")).toBeNull();
    expect(parseChatLine("[1]")).toBeNull();
    expect(parseChatLine(JSON.stringify({ type: "delta", text: 1 }))).toBeNull();
    expect(parseChatLine(JSON.stringify({ type: "done" }))).toBeNull();
  });
});

describe("parseChatLine 모양 검사", () => {
  it("done 에 quota 나 sources 가 빠지면 건너뛴다 (화면이 깨지지 않게)", () => {
    expect(parseChatLine(JSON.stringify({ type: "done", answer: "a", sources: [], mode: "open" }))).toBeNull();
    expect(parseChatLine(JSON.stringify({ type: "done", answer: "a", quota: { remaining: 1, limit: 2, windowHours: 12 }, mode: "open" }))).toBeNull();
  });
  it("error 의 quota 는 모양이 맞을 때만 받는다", () => {
    expect(parseChatLine(JSON.stringify({ type: "error", message: "m", quota: { remaining: "x" } }))).toEqual({ type: "error", message: "m" });
    const q = { remaining: 1, limit: 2, windowHours: 12 };
    expect(parseChatLine(JSON.stringify({ type: "error", message: "m", quota: q }))).toEqual({ type: "error", message: "m", quota: q });
  });
});

describe("classifyChatResponse", () => {
  const json = (status: number, v: unknown) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
  it("4xx 는 서버 메시지로 거절 (대체 경로로 다시 보내지 않는다)", async () => {
    expect(await classifyChatResponse(json(413, { type: "error", message: "요청이 너무 큽니다." }))).toEqual({ kind: "refused", message: "요청이 너무 큽니다." });
    expect(await classifyChatResponse(json(400, { type: "error", message: "잘못된 요청입니다 (subjectId)." }))).toEqual({ kind: "refused", message: "잘못된 요청입니다 (subjectId)." });
    expect(await classifyChatResponse(new Response("<html>", { status: 403 }))).toEqual({ kind: "refused", message: "" });
  });
  it("200 ndjson 은 스트림, 5xx·ndjson 아닌 200 은 대체 경로", async () => {
    const ok = await classifyChatResponse(new Response('{"type":"delta","text":"a"}\n', { headers: { "content-type": "application/x-ndjson; charset=utf-8" } }));
    expect(ok.kind).toBe("stream");
    expect((await classifyChatResponse(json(500, { message: "x" }))).kind).toBe("fallback");
    expect((await classifyChatResponse(json(404, { message: "x" }))).kind).toBe("fallback"); // 처리기가 내지 않는 4xx 는 대체 경로
    expect((await classifyChatResponse(json(429, { message: "x" }))).kind).toBe("fallback");
    expect((await classifyChatResponse(new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }))).kind).toBe("fallback");
  });
});

describe("요청 순번", () => {
  it("새 요청이 시작되면 앞 요청(과 그 재조회)의 늦은 결과는 최신이 아니다", () => {
    const ref = { current: 0 };
    const a = nextRequestSeq(ref);
    expect(isLatestRequest(ref, a)).toBe(true); // 새 요청이 없으면 재조회 결과를 반영한다
    const b = nextRequestSeq(ref);
    expect(isLatestRequest(ref, a)).toBe(false); // a 의 늦은 재조회는 버린다
    expect(isLatestRequest(ref, b)).toBe(true);
    expect(b).toBeGreaterThan(a);
  });
});
