import { describe, expect, it } from "vitest";
import type { Db } from "@/shared/db/types";
import { makeVariantDeps } from "./make-deps";

describe("makeVariantDeps", () => {
  it("모델 단가를 모르면 DB 를 건드리기 전에 price_unknown 으로 막는다", async () => {
    const db = new Proxy({}, { get() { throw new Error("DB 접근 금지"); } }) as unknown as Db;
    expect(await makeVariantDeps(db, null, { models: { generate: "알 수 없는 모델", judge: "다른 모델" } })).toEqual({ ok: false, error: "price_unknown" });
  });
});
