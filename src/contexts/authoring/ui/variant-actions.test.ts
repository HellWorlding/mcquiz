import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/contexts/access/server", () => ({ getCurrentUser: async () => ({ id: "u1", isAdmin: false }), getAuthUser: async () => ({ id: "u1", email: "" }) }));
vi.mock("@/shared/db/server", () => ({ sessionDb: async () => ({}) }));
const state = vi.hoisted(() => ({ model: "gpt-6.1-terra", deps: null as unknown, openai: true }));
vi.mock("@/shared/env", () => ({
  hasOpenAI: () => state.openai,
  get env() { return { openaiModelGenerate: state.model, openaiModelJudge: state.model }; },
}));
vi.mock("../infrastructure/make-deps", async (orig) => {
  const m = await orig<typeof import("../infrastructure/make-deps")>();
  const { ok, err } = await import("@/shared/result");
  return { ...m, makeVariantDeps: async () => (state.deps ? ok(state.deps) : err("price_unknown")) };
});
const createVariants = vi.hoisted(() => vi.fn(async () => ({ ok: true, data: { fake: true } })));
vi.mock("../application/create-variants", () => ({ createVariants }));

import { createVariantsAction } from "./actions";
import { isVariantEnabled } from "./loaders";
import { checkActionInput } from "./variant-view";

const Q1 = "11111111-1111-4111-8111-111111111111";
const Q2 = "22222222-2222-4222-8222-222222222222";

describe("변형 만들기 액션", () => {
  it("단가를 아는 모델이면 버튼을 보인다", async () => {
    state.model = "gpt-6.1-terra";
    expect(await isVariantEnabled()).toBe(true);
  });
  it("단가표에 없는 모델이면 버튼을 숨긴다", async () => {
    state.model = "unknown-model";
    expect(await isVariantEnabled()).toBe(false);
    state.model = "gpt-6.1-terra";
  });
  it("deps 를 만들 수 없으면(price_unknown) unavailable", async () => {
    state.deps = null;
    const r = await createVariantsAction({ requestId: "r", items: [{ questionId: Q1, count: 1 }] });
    expect(r).toMatchObject({ ok: false, code: "unavailable" });
    expect(createVariants).not.toHaveBeenCalled();
  });
  it("OpenAI 키가 없으면 deps 가 있어도 unavailable (접수 전 차단)", async () => {
    state.deps = { marker: 1 };
    state.openai = false;
    createVariants.mockClear();
    const r = await createVariantsAction({ requestId: "r", items: [{ questionId: Q1, count: 1 }] });
    state.openai = true;
    expect(r).toMatchObject({ ok: false, code: "unavailable" });
    expect(createVariants).not.toHaveBeenCalled();
  });
  it("deps 가 있으면 액션이 use case 에 검증된 입력을 넘긴다", async () => {
    state.deps = { marker: 1 };
    const r = await createVariantsAction({ requestId: "r", items: [{ questionId: Q1, count: 1 }] });
    expect(r).toMatchObject({ ok: true });
    expect(createVariants).toHaveBeenCalledWith(state.deps, expect.objectContaining({ requestId: "r" }));
  });
  it("잘못된 입력은 예외 없이 bad_request", async () => {
    for (const bad of [null, {}, { requestId: "r", items: null }, { requestId: "", items: [{ questionId: Q1, count: 1 }] }]) {
      expect(await createVariantsAction(bad as never)).toMatchObject({ ok: false, code: "bad_request" });
    }
  });
});

describe("checkActionInput", () => {
  const ok = (items: unknown) => checkActionInput({ requestId: "r", items }).ok;
  it("형식·길이·개수 합을 검사한다", () => {
    expect(ok([{ questionId: Q1, count: 2 }, { questionId: Q2, count: 3 }])).toBe(true);
    expect(ok([{ questionId: Q1, count: 3 }, { questionId: Q2, count: 3 }])).toBe(false); // 합 6
    expect(ok([])).toBe(false);
    expect(ok(Array.from({ length: 6 }, () => ({ questionId: Q1, count: 1 })))).toBe(false);
    expect(ok([{ questionId: "q1", count: 1 }])).toBe(false);
    expect(ok([{ questionId: 5, count: 1 }])).toBe(false);
    expect(ok([{ questionId: Q1, count: 1.5 }])).toBe(false);
    expect(ok([{ questionId: Q1, count: 0 }])).toBe(false);
    expect(checkActionInput({ requestId: "x".repeat(101), items: [{ questionId: Q1, count: 1 }] }).ok).toBe(false);
  });
});
