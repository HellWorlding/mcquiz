import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/db/database.types";
import type { Db } from "@/shared/db/types";
import { aiUsageRepo } from "@/contexts/knowledge/infrastructure/supabase/ai-usage.repo";
import { chatLogRepo } from "@/contexts/knowledge/infrastructure/supabase/chat-log.repo";
import { serviceDb, tempSubject, userDb } from "../helpers";

const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

/** D-035: 한도는 올리기만 되는 사용량(knowledge.ai_usage)으로 센다. 사용자는 읽기만, 늘리기는 ai_usage_consume 뿐 */
describe("knowledge ai_usage — 지울 수 없는 사용량", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let me: { db: Db; id: string };
  let other: { db: Db; id: string };
  const since = () => new Date(Date.now() - 10 * 60_000).toISOString();
  const countAll = async (userId: string) => {
    const { count } = await serviceDb().schema("knowledge").from("ai_usage").select("id", { count: "exact", head: true }).eq("user_id", userId);
    return count ?? 0;
  };

  beforeAll(async () => {
    subject = await tempSubject("public");
    const a = await userDb("aiusage-owner@test.local");
    const b = await userDb("aiusage-other@test.local");
    me = { db: a.db as unknown as Db, id: a.id };
    other = { db: b.db as unknown as Db, id: b.id };
  });
  afterAll(async () => {
    try {
      const ids = [me?.id, other?.id].filter((x): x is string => typeof x === "string");
      if (ids.length) {
        await serviceDb().schema("knowledge").from("ai_usage").delete().in("user_id", ids);
        await serviceDb().schema("knowledge").from("chat_logs").delete().in("user_id", ids);
      }
    } finally {
      await subject?.cleanup();
    }
  });

  it("consume 은 호출자 본인 행 1건을 남기고 그 시각을 돌려준다. 본인은 읽고, 남의 행은 안 보인다", async () => {
    const before = await countAll(me.id);
    const at = await aiUsageRepo(me.db).consume();
    expect(Number.isNaN(Date.parse(at))).toBe(false);
    expect(await countAll(me.id)).toBe(before + 1);
    const mine = await aiUsageRepo(me.db).timestampsSince(me.id, since());
    expect(mine.map((s) => Date.parse(s))).toContain(Date.parse(at));
    await aiUsageRepo(other.db).consume();
    expect(await aiUsageRepo(me.db).timestampsSince(other.id, since())).toEqual([]);
    const { data } = await me.db.schema("knowledge").from("ai_usage").select("user_id");
    expect(new Set((data ?? []).map((r) => r.user_id))).toEqual(new Set([me.id]));
  });

  it("직접 insert·update·delete 는 거부되거나 0건 (행 수·시각 그대로)", async () => {
    await aiUsageRepo(me.db).consume();
    const before = await countAll(me.id);
    const k = me.db.schema("knowledge").from("ai_usage");
    const ins = await k.insert({ user_id: me.id });
    expect(ins.error).not.toBeNull();
    const old = new Date(Date.now() - 24 * 3600_000).toISOString();
    const upd = await me.db.schema("knowledge").from("ai_usage").update({ created_at: old }).eq("user_id", me.id).select("id");
    expect(upd.error !== null || (upd.data ?? []).length === 0).toBe(true);
    const del = await me.db.schema("knowledge").from("ai_usage").delete().eq("user_id", me.id).select("id");
    expect(del.error !== null || (del.data ?? []).length === 0).toBe(true);
    expect(await countAll(me.id)).toBe(before);
    const { data: oldRows } = await serviceDb().schema("knowledge").from("ai_usage").select("id").eq("user_id", me.id).lt("created_at", new Date(Date.now() - 3600_000).toISOString());
    expect(oldRows).toEqual([]);
  });

  it("chat_logs 를 지워도 사용량(한도 기준)은 줄지 않는다", async () => {
    const logs = chatLogRepo(me.db);
    const id = await logs.insertPending({ userId: me.id, subjectId: subject.id, questionId: null, question: "q" });
    await aiUsageRepo(me.db).consume();
    const before = (await aiUsageRepo(me.db).timestampsSince(me.id, since())).length;
    await logs.remove(id);
    await me.db.schema("knowledge").from("chat_logs").delete().eq("user_id", me.id);
    const { data: left } = await serviceDb().schema("knowledge").from("chat_logs").select("id").eq("user_id", me.id);
    expect(left).toEqual([]);
    expect((await aiUsageRepo(me.db).timestampsSince(me.id, since())).length).toBe(before);
  });

  it("비로그인(anon)·service role 호출은 거부된다", async () => {
    const a = await anon().schema("knowledge").rpc("ai_usage_consume");
    expect(a.error).not.toBeNull();
    const s = await serviceDb().schema("knowledge").rpc("ai_usage_consume");
    expect(s.error).not.toBeNull();
  });
});
