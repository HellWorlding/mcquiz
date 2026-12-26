import { describe, expect, it, vi } from "vitest";

const unstableCache = vi.fn((fn: () => Promise<unknown>) => fn);
const overview = vi.fn(async () => [{ mode: "practice" }]);

vi.mock("next/cache", () => ({ unstable_cache: unstableCache, revalidateTag: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn(() => ({})) }));
vi.mock("./supabase/category.repo", () => ({ categoryRepo: () => ({ overview }) }));

const { cachedPublicOverviewRows, usesPublicOverviewCache } = await import("./public-overview");

describe("공개 읽기 모델 캐시", () => {
  it("요청 간 캐시는 운영 빌드에서만 쓴다 (개발 서버·e2e·테스트는 매번 읽는다)", () => {
    expect(usesPublicOverviewCache("production")).toBe(true);
    expect(usesPublicOverviewCache("development")).toBe(false);
    expect(usesPublicOverviewCache("test")).toBe(false);
    expect(usesPublicOverviewCache(undefined)).toBe(false);
  });

  it("운영이 아니면 Next 캐시를 만들지 않고 공개 읽기 모델을 바로 읽는다", async () => {
    expect(await cachedPublicOverviewRows()).toEqual([{ mode: "practice" }]);
    expect(await cachedPublicOverviewRows()).toEqual([{ mode: "practice" }]);
    expect(overview).toHaveBeenCalledTimes(2);
    expect(overview).toHaveBeenCalledWith({ publicOnly: true });
    expect(unstableCache).not.toHaveBeenCalled();
  });
});
