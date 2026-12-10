import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/contexts/access/server", () => ({ getCurrentUser: async () => ({ id: "u1", isAdmin: false }) }));
vi.mock("@/shared/db/server", () => ({ sessionDb: async () => ({}) }));
vi.mock("@/shared/env", () => ({ hasOpenAI: () => true, env: {} }));

import { createVariantsAction } from "./actions";
import { isVariantEnabled } from "./loaders";
import { checkActionInput } from "./variant-view";

const Q1 = "11111111-1111-4111-8111-111111111111";
const Q2 = "22222222-2222-4222-8222-222222222222";

describe("변형 만들기 액션", () => {
  it("플래그가 꺼져 있으면 키가 있고 로그인해도 버튼을 숨긴다", async () => {
    expect(await isVariantEnabled()).toBe(false);
  });
  it("어댑터가 준비되지 않으면 unavailable", async () => {
    const r = await createVariantsAction({ requestId: "r", items: [{ questionId: Q1, count: 1 }] });
    expect(r).toMatchObject({ ok: false, code: "unavailable" });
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
