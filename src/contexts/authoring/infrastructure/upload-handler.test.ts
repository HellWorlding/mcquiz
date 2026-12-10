import { describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import type { Db } from "@/shared/db/types";
import { ok } from "@/shared/result";
import { makeUploadIntakeDeps, uploadHandler } from "./upload-handler";
import { intakeUpload } from "../application/upload-intake";
import { validateBrief } from "../domain/brief";

const user: CurrentUser = { id: "u1", email: "u@x", displayName: null, isAdmin: false, aiLimit: null };
const brief = (() => { const b = validateBrief({}); if (!b.ok) throw new Error("brief"); return b.data; })();

function fakeAdmin(admitResult: { data?: unknown; error?: { message: string } }) {
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    void args;
    if (name === "admit_job") return { data: admitResult.data ?? null, error: admitResult.error ?? null };
    return { data: null, error: null };
  });
  const from = vi.fn(() => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { status: "running" }, error: null }) }) }) }) }));
  const admin = { schema: () => ({ rpc, from }) } as unknown as Db;
  return { admin, rpc };
}
const session = { schema: () => { throw new Error("세션 클라이언트는 쓰기에 쓰지 않는다"); } } as unknown as Db;
const extractor = () => ({ extract: vi.fn(async () => ok({ text: "본문" })) });
const sink = { accept: vi.fn(async () => ok(undefined)) };

describe("업로드 입구 deps 조립 (D-042)", () => {
  it("세션 사용자 id 를 p_owner 로 넘겨 admit_job 을 부르고, 통과하면 추출한다", async () => {
    const { admin, rpc } = fakeAdmin({ data: { job_id: "j1", status: "queued", reused: false } });
    const ex = extractor();
    const deps = makeUploadIntakeDeps(session, user, { extractor: ex, sink, admin: () => admin, models: { generate: "g", judge: "j" } });
    const res = await intakeUpload(deps, { requestId: "r1", filename: "a.pdf", bytes: new Uint8Array([1]), brief });
    expect(res.ok).toBe(true);
    const admit = rpc.mock.calls.find((c) => c[0] === "admit_job")!;
    expect(admit[1]).toMatchObject({ p_owner: "u1", p_kind: "upload", p_idempotency_key: "upload:r1" });
    expect(JSON.stringify(admit[1])).not.toContain("a.pdf");
    expect(ex.extract).toHaveBeenCalledTimes(1);
  });

  it("한도 거부(daily_cap)면 추출 0, 사용자 문구", async () => {
    const { admin } = fakeAdmin({ error: { message: "daily_cap" } });
    const ex = extractor();
    const deps = makeUploadIntakeDeps(session, user, { extractor: ex, sink, admin: () => admin, models: { generate: "g", judge: "j" } });
    const res = await intakeUpload(deps, { requestId: "r1", filename: "a.pdf", bytes: new Uint8Array([1]), brief });
    expect(res).toMatchObject({ ok: false, code: "daily_cap" });
    expect(ex.extract).not.toHaveBeenCalled();
  });

  it("비로그인이면 deps.user 가 null 이고 DB 호출 없이 거부", async () => {
    const { admin, rpc } = fakeAdmin({});
    const ex = extractor();
    const deps = makeUploadIntakeDeps(session, null, { extractor: ex, sink, admin: () => admin });
    expect(deps.user).toBeNull();
    const res = await intakeUpload(deps, { requestId: "r1", filename: "a.pdf", bytes: new Uint8Array([1]), brief });
    expect(res).toMatchObject({ ok: false, code: "guest" });
    expect(rpc).not.toHaveBeenCalled();
    expect(ex.extract).not.toHaveBeenCalled();
  });

  it("서비스 키가 없어 admin 을 못 만들면 닫는다(추출 0)", async () => {
    const ex = extractor();
    const deps = makeUploadIntakeDeps(session, user, { extractor: ex, sink, admin: () => { throw new Error("no key"); }, models: { generate: "g", judge: "j" } });
    const res = await intakeUpload(deps, { requestId: "r1", filename: "a.pdf", bytes: new Uint8Array([1]), brief });
    expect(res).toMatchObject({ ok: false, code: "breaker" });
    expect(ex.extract).not.toHaveBeenCalled();
  });

  it("라우트용 uploadHandler 는 연결 전에는 503", async () => {
    const res = await uploadHandler(new Request("http://x/u", { method: "POST" }));
    expect(res.status).toBe(503);
  });
});
