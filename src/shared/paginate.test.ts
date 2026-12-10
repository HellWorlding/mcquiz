import { describe, expect, it } from "vitest";
import { allRows } from "./paginate";

describe("allRows", () => {
  it("1000행 쪽을 끝까지 이어 받는다", async () => {
    const all = Array.from({ length: 2300 }, (_, i) => i);
    const rows = await allRows<number>(async (f, to) => ({ data: all.slice(f, to + 1) }));
    expect(rows).toHaveLength(2300);
  });
  it("조회 오류는 빈 결과로 삼키지 않고 던진다", async () => {
    await expect(allRows<number>(async () => ({ data: null, error: { message: "boom" } }))).rejects.toThrow("boom");
  });
});
