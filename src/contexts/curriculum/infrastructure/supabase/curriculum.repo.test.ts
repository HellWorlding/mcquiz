import { describe, expect, it } from "vitest";
import { PAGE_SIZE, readAll } from "./curriculum.repo";

const table = (n: number) => Array.from({ length: n }, (_, i) => i);
const source = (rows: number[], seen: [number, number][] = []) => async (from: number, to: number) => {
  seen.push([from, to]);
  return { data: rows.slice(from, to + 1), error: null };
};

describe("readAll: 응답 상한을 넘는 표도 끝까지 읽는다", () => {
  it("쪽 크기의 배수와 아닌 크기 모두 빠짐없이 모은다", async () => {
    for (const n of [0, 1, PAGE_SIZE - 1, PAGE_SIZE, PAGE_SIZE + 1, PAGE_SIZE * 2 + 7, 1020]) {
      expect(await readAll("t", source(table(n)))).toEqual(table(n));
    }
  });
  it("1,020행은 세 쪽으로 읽는다", async () => {
    const seen: [number, number][] = [];
    await readAll("t", source(table(1020), seen));
    expect(seen).toEqual([[0, 499], [500, 999], [1000, 1499]]);
  });
  it("중간 쪽이 실패하면 일부만 담은 성공 대신 던진다", async () => {
    let calls = 0;
    const failing = async () => (++calls === 2 ? { data: null, error: { message: "boom" } } : { data: table(PAGE_SIZE), error: null });
    await expect(readAll("레슨 조회", failing)).rejects.toThrow("레슨 조회: boom");
  });
});
