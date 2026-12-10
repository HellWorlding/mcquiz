import { afterEach, describe, expect, it, vi } from "vitest";
import { submitUpload, UPLOAD_ENDPOINT } from "./upload-client";

const brief = { choiceCount: 4 as const, kind: "concept" as const, mix: { 2: 70, 3: 30 }, count: 10, unitName: null, note: null };
const file = new File(["x"], "a.md");
const stub = (r: () => Promise<Response>) => { const f = vi.fn(r); vi.stubGlobal("fetch", f); return f; };
afterEach(() => vi.unstubAllGlobals());

describe("submitUpload", () => {
  it("성공: jobId, 요청에 requestId·brief·file 포함", async () => {
    const f = stub(async () => Response.json({ ok: true, data: { jobId: "j1" } }));
    expect(await submitUpload(file, brief, "req-1")).toEqual({ ok: true, jobId: "j1" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    const body = init.body as FormData;
    expect(url).toBe(UPLOAD_ENDPOINT);
    expect(body.get("requestId")).toBe("req-1");
    expect(JSON.parse(body.get("brief") as string).count).toBe(10);
    expect(body.get("file")).toBeInstanceOf(File);
  });
  it("실패: 코드만 돌려주고 서버 message 는 버린다", async () => {
    stub(async () => Response.json({ ok: false, error: "daily_cap", message: "서버 문구" }, { status: 429 }));
    expect(await submitUpload(file, brief, "r")).toEqual({ ok: false, code: "daily_cap" });
  });
  it("413 은 too_large", async () => {
    stub(async () => new Response("Payload Too Large", { status: 413 }));
    expect(await submitUpload(file, brief, "r")).toEqual({ ok: false, code: "too_large" });
  });
  it("JSON 아닌 응답(413 아님)은 generic", async () => {
    stub(async () => new Response("<html>", { status: 500 }));
    expect(await submitUpload(file, brief, "r")).toEqual({ ok: false, code: "generic" });
  });
  it("모양이 다른 JSON·코드 없음은 generic", async () => {
    stub(async () => Response.json({ ok: false }, { status: 500 }));
    expect(await submitUpload(file, brief, "r")).toEqual({ ok: false, code: "generic" });
  });
  it("네트워크 예외는 network", async () => {
    stub(async () => { throw new TypeError("fail"); });
    expect(await submitUpload(file, brief, "r")).toEqual({ ok: false, code: "network" });
  });
});
