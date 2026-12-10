import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { err, ok } from "@/shared/result";
import type { UploadIntakeDeps } from "../application/upload-intake";
import { UPLOAD_MAX_BYTES } from "../domain/upload-limits";
import { handleUploadRequest } from "./upload-route";

function makeDeps(over: { user?: { id: string } | null; admit?: unknown; extract?: unknown } = {}) {
  const extract = vi.fn(async () => ok({ text: "본문 텍스트", pages: 2 }));
  const accept = vi.fn(async () => ok(undefined));
  const admit = vi.fn(async () => ({ ok: true as const, data: { jobId: "j1", status: "queued" as const, reused: false } }));
  const start = vi.fn(async () => ok(undefined));
  const finish = vi.fn(async () => ok(undefined));
  const deps = {
    user: over.user === undefined ? { id: "u1" } : over.user,
    models: { generate: "g", judge: "j" },
    jobs: { admit: (over.admit as typeof admit) ?? admit, start, finish },
    extractor: { extract: (over.extract as typeof extract) ?? extract },
    sink: { accept },
    reserve: { estimatedUsd: 0.1, maxUsd: 0.3 },
    promptVersion: "p",
  } as unknown as UploadIntakeDeps;
  return { deps, extract: (over.extract as typeof extract) ?? extract, accept, admit: (over.admit as typeof admit) ?? admit, finish };
}

function multipart(file: Uint8Array, name = "비밀-파일.pdf", brief: unknown = {}) {
  const fd = new FormData();
  fd.set("brief", typeof brief === "string" ? brief : JSON.stringify(brief));
  fd.set("file", new File([file as BlobPart], name, { type: "application/pdf" }));
  return fd;
}
async function post(fd: FormData, headers: Record<string, string> = {}) {
  const probe = new Request("http://x/u", { method: "POST", body: fd });
  const buf = new Uint8Array(await probe.arrayBuffer());
  const ct = probe.headers.get("content-type")!;
  return { buf, ct, headers: { "content-type": ct, ...headers } };
}
const req = (body: BodyInit | null, headers: Record<string, string>) =>
  new Request("http://x/u", { method: "POST", body, headers, duplex: "half" } as RequestInit);

afterEach(() => vi.restoreAllMocks());

describe("업로드 입구", () => {
  it("정상: 접수 → 추출 → 인계, 파일 이름은 접수 params 에 들어가지 않는다", async () => {
    const t = makeDeps();
    const { buf, headers } = await post(multipart(new Uint8Array([1, 2, 3])));
    const res = await handleUploadRequest(req(buf, { ...headers, "content-length": String(buf.length) }), t.deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, data: { jobId: "j1" } });
    expect(t.extract).toHaveBeenCalledTimes(1);
    expect(t.accept).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(t.admit.mock.calls)).not.toContain("비밀-파일");
  });

  it("deps 없으면 503 (안전 추출 연결 전)", async () => {
    const res = await handleUploadRequest(req("x", { "content-type": "multipart/form-data; boundary=a" }), null);
    expect(res.status).toBe(503);
  });

  it("비로그인은 401 + error guest", async () => {
    const t = makeDeps({ user: null });
    const res = await handleUploadRequest(req("x", { "content-type": "multipart/form-data; boundary=a" }), t.deps);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ ok: false, error: "guest" });
    expect(t.extract).not.toHaveBeenCalled();
    expect(t.admit).not.toHaveBeenCalled();
  });

  it("content-length 가 상한 초과면 본문을 읽지 않고 413 (UG11)", async () => {
    const t = makeDeps();
    let pulled = false;
    const body = new ReadableStream<Uint8Array>({ pull(c) { pulled = true; c.enqueue(new Uint8Array(10)); c.close(); } }, { highWaterMark: 0 });
    const res = await handleUploadRequest(req(body, { "content-type": "multipart/form-data; boundary=a", "content-length": String(UPLOAD_MAX_BYTES * 2) }), t.deps);
    expect(res.status).toBe(413);
    expect(pulled).toBe(false);
    expect(t.admit).not.toHaveBeenCalled();
    expect(t.extract).not.toHaveBeenCalled();
  });

  it("content-length 가 없거나 거짓(작게 선언)이어도 읽는 중 상한에서 끊고 처리 시작 안 함", async () => {
    for (const lie of [undefined, "10"]) {
      const t = makeDeps();
      let chunks = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(c) { chunks++; c.enqueue(new Uint8Array(1024 * 1024)); if (chunks > 100) c.close(); },
      }, { highWaterMark: 0 });
      const res = await handleUploadRequest(req(body, { "content-type": "multipart/form-data; boundary=a", ...(lie ? { "content-length": lie } : {}) }), t.deps);
      expect(res.status).toBe(413);
      expect(chunks).toBeLessThan(40); // 상한(~20MB) 근처에서 멈춤
      expect(t.admit).not.toHaveBeenCalled();
      expect(t.extract).not.toHaveBeenCalled();
    }
  });

  it("brief 가 없거나 검증에 실패하면 400, 접수·추출 호출 0", async () => {
    const t = makeDeps();
    const bad = await post(multipart(new Uint8Array([1]), "a.pdf", { count: 9999 }));
    const r1 = await handleUploadRequest(req(bad.buf, bad.headers), t.deps);
    expect(r1.status).toBe(400);
    expect((await r1.json()).error).toBe("count");
    const junk = await post(multipart(new Uint8Array([1]), "a.pdf", "{깨짐"));
    expect((await handleUploadRequest(req(junk.buf, junk.headers), t.deps)).status).toBe(400);
    expect(t.admit).not.toHaveBeenCalled();
    expect(t.extract).not.toHaveBeenCalled();
  });

  it("깨진 content-length 는 400", async () => {
    const t = makeDeps();
    const res = await handleUploadRequest(req("x", { "content-type": "multipart/form-data; boundary=a", "content-length": "abc" }), t.deps);
    expect(res.status).toBe(400);
    expect(t.extract).not.toHaveBeenCalled();
  });

  it("multipart 가 아니면 415", async () => {
    const t = makeDeps();
    const res = await handleUploadRequest(req("x", { "content-type": "application/json" }), t.deps);
    expect(res.status).toBe(415);
  });

  it("한도 초과면 추출 호출 0, 사용자 문구로 429", async () => {
    const admit = vi.fn(async () => ({ ok: false as const, code: "daily_cap" as const, error: "오늘 만들 수 있는 횟수를 모두 썼어요. 내일 다시 시도해 주세요" }));
    const t = makeDeps({ admit });
    const { buf, headers } = await post(multipart(new Uint8Array([1])));
    const res = await handleUploadRequest(req(buf, headers), t.deps);
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("daily_cap");
    expect(t.extract).not.toHaveBeenCalled();
  });

  it("추출 실패는 작업을 failed 로 마감하고 사용자 문구를 돌려준다", async () => {
    const extract = vi.fn(async () => err("too_many_pages"));
    const t = makeDeps({ extract });
    const { buf, headers } = await post(multipart(new Uint8Array([1])));
    const res = await handleUploadRequest(req(buf, headers), t.deps);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ ok: false, error: "too_many_pages" });
    expect(t.finish).toHaveBeenCalledWith("u1", "j1", "failed", "extract_failed");
  });

  it("추출기가 예외를 던져도 파일 이름·내용 없는 문구로 답한다", async () => {
    const extract = vi.fn(async () => { throw new Error("비밀-파일.pdf 본문 유출"); });
    const t = makeDeps({ extract });
    const { buf, headers } = await post(multipart(new Uint8Array([1])));
    const res = await handleUploadRequest(req(buf, headers), t.deps);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("비밀-파일");
  });

  it("UG12: 로그에 이름·본문이 없고, 입구 코드는 파일 시스템을 쓰지 않는다", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const extract = vi.fn(async () => err("읽지 못했어요"));
    const t = makeDeps({ extract });
    const { buf, headers } = await post(multipart(new Uint8Array([7, 7, 7])));
    await handleUploadRequest(req(buf, headers), t.deps);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    for (const f of ["upload-route.ts", "../application/upload-intake.ts"]) {
      const src = readFileSync(new URL(f, import.meta.url), "utf8");
      expect(src).not.toMatch(/node:fs|from "fs"|node:os|tmpdir|createWriteStream|writeFile|console\./);
    }
  });

  it("처리가 끝나면 받은 본문 버퍼를 0 으로 지운다 (즉시 해제)", async () => {
    let seen: Uint8Array | null = null;
    const extract = vi.fn(async (i: { bytes: Uint8Array; filename: string }) => { seen = i.bytes; return ok({ text: "t" }); });
    const t = makeDeps({ extract });
    const { buf, headers } = await post(multipart(new Uint8Array([9, 9, 9, 9])));
    await handleUploadRequest(req(buf, headers), t.deps);
    expect(seen).not.toBeNull();
    expect([...(seen as unknown as Uint8Array)].every((b) => b === 0)).toBe(true);
  });

  it("다른 사이트에서 온 요청은 403, 본문·접수·추출 0", async () => {
    for (const h of <Record<string, string>[]>[{ origin: "https://evil.example", host: "app.example" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "not a url", host: "app.example" }]) {
      const t = makeDeps();
      let pulled = false;
      const body = new ReadableStream<Uint8Array>({ pull(c) { pulled = true; c.close(); } }, { highWaterMark: 0 });
      const res = await handleUploadRequest(req(body, { "content-type": "multipart/form-data; boundary=a", ...h }), t.deps);
      expect(res.status).toBe(403);
      expect(pulled).toBe(false);
      expect(t.admit).not.toHaveBeenCalled();
    }
  });

  it("같은 사이트(Origin=Host, same-origin)는 통과", async () => {
    const t = makeDeps();
    const { buf, headers } = await post(multipart(new Uint8Array([1])));
    const res = await handleUploadRequest(req(buf, { ...headers, origin: "https://app.example", host: "app.example", "sec-fetch-site": "same-origin" }), t.deps);
    expect(res.status).toBe(200);
  });

  it("같은 사용자의 업로드가 진행 중이면 두 번째는 본문을 읽기 전에 429 busy, 끝나면 다시 가능", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const extract = vi.fn(async () => { await gate; return ok({ text: "t" }); });
    const t = makeDeps({ extract });
    const first = await post(multipart(new Uint8Array([1])));
    const p1 = handleUploadRequest(req(first.buf, first.headers), t.deps);
    await vi.waitFor(() => expect(extract).toHaveBeenCalled());
    let pulled = false;
    const body = new ReadableStream<Uint8Array>({ pull(c) { pulled = true; c.close(); } }, { highWaterMark: 0 });
    const r2 = await handleUploadRequest(req(body, { "content-type": "multipart/form-data; boundary=a" }), t.deps);
    expect(r2.status).toBe(429);
    expect((await r2.json()).error).toBe("busy");
    expect(pulled).toBe(false);
    release();
    expect((await p1).status).toBe(200);
    const again = await post(multipart(new Uint8Array([1])));
    expect((await handleUploadRequest(req(again.buf, again.headers), t.deps)).status).toBe(200);
  });

  it("추출기가 준 임의 문자열(파일 이름 등)은 응답에 나가지 않고 고정 문구로 바뀐다", async () => {
    const extract = vi.fn(async () => err("비밀-파일.pdf 를 읽다 실패: /tmp/x"));
    const t = makeDeps({ extract });
    const { buf, headers } = await post(multipart(new Uint8Array([1])));
    const res = await handleUploadRequest(req(buf, headers), t.deps);
    const text = JSON.stringify(await res.json());
    expect(res.status).toBe(422);
    expect(text).not.toContain("비밀-파일");
    expect(text).not.toContain("/tmp");
    expect(text).toContain("extract_failed");
  });

  it("인계(sink) 오류 문장도 응답에 나가지 않는다", async () => {
    const t = makeDeps();
    (t.deps.sink as { accept: unknown }).accept = async () => err("DB 비밀번호 abc 오류");
    const { buf, headers } = await post(multipart(new Uint8Array([1])));
    const res = await handleUploadRequest(req(buf, headers), t.deps);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("비밀번호");
  });
});
