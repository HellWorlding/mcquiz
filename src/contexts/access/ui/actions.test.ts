import { beforeEach, describe, expect, it, vi } from "vitest";

const setSession = vi.fn<(...args: unknown[]) => Promise<{ error: Error | null }>>(async () => ({ error: null }));
const signUp = vi.fn();
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://q.example" }) }));
vi.mock("@/shared/db/server", () => ({ sessionDb: async () => ({ auth: { setSession } }) }));
vi.mock("@/shared/db/implicit", () => ({ implicitAuthDb: () => ({ auth: { signUp } }) }));
vi.mock("@/shared/db/admin", () => ({ adminDb: vi.fn() }));
vi.mock("../infrastructure/session", () => ({ getCurrentUser: vi.fn() }));
vi.mock("../infrastructure/make-deps", () => ({ makeAccessDeps: vi.fn() }));

import { signupAction } from "./actions";

function form(o: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
}

describe("signupAction", () => {
  beforeEach(() => { setSession.mockClear(); signUp.mockReset(); });
  it("세션이 바로 오면 쿠키 세션으로 옮기고 / 로 간다", async () => {
    signUp.mockResolvedValue({ data: { session: { access_token: "a", refresh_token: "r" } }, error: null });
    await expect(signupAction({}, form({ email: "a@b.c", password: "secret1" }))).rejects.toThrow("REDIRECT:/");
    expect(setSession).toHaveBeenCalledWith({ access_token: "a", refresh_token: "r" });
  });
  it("세션 저장이 실패하면 가입 완료 + 재로그인 안내(홈으로 가지 않는다)", async () => {
    signUp.mockResolvedValue({ data: { session: { access_token: "a", refresh_token: "r" } }, error: null });
    setSession.mockResolvedValueOnce({ error: new Error("x") });
    const r = await signupAction({}, form({ email: "a@b.c", password: "secret1" }));
    expect(r.message).toContain("가입은 완료");
  });
  it("세션이 없으면 확인 메일 안내, redirectTo 는 /auth/recover", async () => {
    signUp.mockResolvedValue({ data: { session: null }, error: null });
    const r = await signupAction({}, form({ email: "a@b.c", password: "secret1" }));
    expect(r.message).toContain("가입 확인 메일");
    expect(setSession).not.toHaveBeenCalled();
    expect(signUp.mock.calls[0][0].options.emailRedirectTo).toBe("https://q.example/auth/recover?next=%2F");
  });
});
