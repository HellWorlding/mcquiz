import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** 세트 문항 순서(idsBySet): ord 순, 같은 ord 는 id 순으로 고정 (응시 시험지 번호 ME9 의 근거). 조회 오류는 빈 세트로 보지 않는다 */
describe("catalog 세트 문항 순서", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let api: ReturnType<typeof makeCatalogApi>;
  let setId = "";
  let ids: { id: string; ord: number }[] = [];

  beforeAll(async () => {
    subject = await tempSubject("public");
    const u = await userDb("set-order@test.local");
    api = makeCatalogApi(u.db, { id: u.id, email: "set-order@test.local", displayName: null, isAdmin: false, aiLimit: null } satisfies CurrentUser, { ai: null });
    const cat = serviceDb().schema("catalog");
    const set = await cat.from("question_sets").insert({ subject_id: subject.id, title: "순서" }).select("id").single();
    if (set.error) throw set.error;
    setId = set.data.id;
    const rows = [2, 1, 1, 1, 0].map((ord, i) => ({ subject_id: subject.id, set_id: setId, ord, prompt: `순서 ${i}`, correct_choice: 1 }));
    const q = await cat.from("questions").insert(rows).select("id, ord");
    if (q.error) throw q.error;
    ids = q.data;
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  it("같은 ord 의 문항은 id 순으로 나온다", async () => {
    const expected = [...ids].sort((a, b) => a.ord - b.ord || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((r) => r.id);
    expect(await api.questionIds({ kind: "set", setId })).toEqual(expected);
    expect(await api.questionIds({ kind: "set", setId })).toEqual(expected);
  });

  it("조회 오류(잘못된 id)는 빈 목록이 아니라 오류", async () => {
    await expect(api.questionIds({ kind: "set", setId: "not-a-uuid" })).rejects.toThrow();
  });
});
