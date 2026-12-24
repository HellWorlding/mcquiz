import { describe, expect, it } from "vitest";
import { hiddenRepo } from "@/contexts/learning/infrastructure/supabase/hidden.repo";
import { userDb } from "../helpers";

const T1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const T2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/** 개인 숨기기 (D-053): 본인 행만 읽고 쓰고 지운다 */
describe("learning.hidden_items RLS", () => {
  it("숨기기·목록·다시 보이기, 같은 항목 중복은 하나", async () => {
    const a = await userDb("hidden-a@test.local");
    const repo = hiddenRepo(a.db);
    await repo.add(a.id, "unit", T1, new Date().toISOString());
    await repo.add(a.id, "unit", T1, new Date().toISOString());
    await repo.add(a.id, "category", T2, new Date().toISOString());
    const list = await repo.list(a.id);
    expect(list.map((i) => `${i.kind}:${i.targetId}`).sort()).toEqual([`category:${T2}`, `unit:${T1}`]);
    await repo.remove(a.id, "unit", T1);
    await repo.remove(a.id, "category", T2);
    expect(await repo.list(a.id)).toEqual([]);
  });

  it("남의 행은 읽지도, 지우지도 못하고, 남의 이름으로 쓰지도 못한다", async () => {
    const a = await userDb("hidden-a2@test.local");
    const b = await userDb("hidden-b2@test.local");
    await hiddenRepo(a.db).add(a.id, "subject", T1, new Date().toISOString());
    // B 가 A 의 행을 조회: 보이지 않는다
    expect(await hiddenRepo(b.db).list(a.id)).toEqual([]);
    // B 가 A 의 행을 지우려 해도 아무것도 지워지지 않는다
    await hiddenRepo(b.db).remove(a.id, "subject", T1);
    expect((await hiddenRepo(a.db).list(a.id)).length).toBe(1);
    // B 가 A 의 user_id 로 넣으면 RLS 가 거부한다
    await expect(hiddenRepo(b.db).add(a.id, "subject", T2, new Date().toISOString())).rejects.toThrow();
    // 종류 검사
    const bad = await b.db.schema("learning").from("hidden_items").insert({ user_id: b.id, kind: "question", target_id: T1 });
    expect(bad.error).not.toBeNull();
    await hiddenRepo(a.db).remove(a.id, "subject", T1);
  });

  it("수정은 못 한다(수정 정책 없음)", async () => {
    const a = await userDb("hidden-a3@test.local");
    await hiddenRepo(a.db).add(a.id, "unit", T1, new Date().toISOString());
    const up = await a.db.schema("learning").from("hidden_items").update({ target_id: T2 }).eq("user_id", a.id).select();
    expect(up.data ?? []).toEqual([]);
    expect((await hiddenRepo(a.db).list(a.id))[0].targetId).toBe(T1);
    await hiddenRepo(a.db).remove(a.id, "unit", T1);
  });
});
