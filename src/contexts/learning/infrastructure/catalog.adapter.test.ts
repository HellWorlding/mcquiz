import { describe, expect, it } from "vitest";
import { catalogQuestions, type CatalogApiSubset } from "./catalog.adapter";

const api = (listSets: CatalogApiSubset["listSets"]) => catalogQuestions({ listSets } as CatalogApiSubset);

describe("catalogQuestions.listSets", () => {
  it("ok 는 목록을 그대로", async () => {
    expect(await api(async () => ({ ok: true, data: [{ id: "s", title: "t" }] })).listSets("S")).toEqual([{ id: "s", title: "t" }]);
  });
  it("err 는 빈 목록이 아니라 던진다(use case 가 구분해 처리)", async () => {
    await expect(api(async () => ({ ok: false, error: "db down" })).listSets("S")).rejects.toThrow("세트를 불러오지 못했습니다");
  });
});
