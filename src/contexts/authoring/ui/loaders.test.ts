import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/contexts/access/server", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/shared/db/server", () => ({ sessionDb: vi.fn() }));

afterEach(() => { vi.resetModules(); vi.doUnmock("@/shared/env"); });

async function load(hasKey: boolean) {
  vi.doMock("@/shared/env", () => ({ hasOpenAI: () => hasKey, env: {} }));
  return (await import("./loaders")).loadUploadFormInfo();
}

describe("loadUploadFormInfo", () => {
  it("키가 없으면 enabled=false (화면 숨김)", async () => {
    expect((await load(false)).enabled).toBe(false);
  });
  it("키가 있어도 연결 전이면 준비 중이고, knowledge 상한을 그대로 표시용으로 넘긴다", async () => {
    const { UPLOAD_LIMITS } = await import("@/contexts/knowledge");
    const info = await load(true);
    // 업로드 입구 연결 전(UPLOAD_WIRED=false)에는 키가 있어도 준비 중. 연결 조각에서 true 로 바꾼다
    expect(info.enabled).toBe(false);
    expect(info.maxBytes).toBe(UPLOAD_LIMITS.maxBytes);
    expect(info.extensions).toContain("pdf");
  });
});
