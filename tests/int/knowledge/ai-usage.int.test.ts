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
  let adm: { db: Db; id: string };
  let lim: { db: Db; id: string };
  let race: { db: Db; id: string };
  /** 한도 검사에 걸리지 않을 만큼 큰 한도 */
  const BIG = 1000;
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
    const c = await userDb("aiusage-admin@test.local", undefined, { admin: true });
    const d = await userDb("aiusage-limit@test.local");
    const e = await userDb("aiusage-race@test.local");
    adm = { db: c.db as unknown as Db, id: c.id };
    lim = { db: d.db as unknown as Db, id: d.id };
    race = { db: e.db as unknown as Db, id: e.id };
    await serviceDb().schema("knowledge").from("ai_usage").delete().in("user_id", [lim.id, race.id]);
  });
  afterAll(async () => {
    try {
      const ids = [me?.id, other?.id, adm?.id, lim?.id, race?.id].filter((x): x is string => typeof x === "string");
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
    const charge = await aiUsageRepo(me.db).consume(BIG);
    expect(charge).not.toBeNull();
    const at = charge!.at;
    expect(Number.isNaN(Date.parse(at))).toBe(false);
    expect(await countAll(me.id)).toBe(before + 1);
    const mine = await aiUsageRepo(me.db).timestampsSince(me.id, since());
    expect(mine.map((s) => Date.parse(s))).toContain(Date.parse(at));
    await aiUsageRepo(other.db).consume(BIG);
    expect(await aiUsageRepo(me.db).timestampsSince(other.id, since())).toEqual([]);
    const { data } = await me.db.schema("knowledge").from("ai_usage").select("user_id");
    expect(new Set((data ?? []).map((r) => r.user_id))).toEqual(new Set([me.id]));
  });

  it("관리자는 남의 사용량을 읽는다", async () => {
    await aiUsageRepo(other.db).consume(BIG);
    expect((await aiUsageRepo(adm.db).timestampsSince(other.id, since())).length).toBeGreaterThan(0);
  });

  /**
   * 두 겹 방어 중 권한 겹(revoke: authenticated 는 select 만)을 고정한다 — 42501 permission denied.
   * RLS 겹(select 외 정책 없음)은 권한이 되살아나도 쓰기를 막지만 여기서는 오류 모양으로 구분하지 않는다
   */
  it("직접 insert·update·delete 는 권한 단계에서 거부 (42501, 행 수·시각 그대로)", async () => {
    await aiUsageRepo(me.db).consume(BIG);
    const before = await countAll(me.id);
    const ins = await me.db.schema("knowledge").from("ai_usage").insert({ user_id: me.id });
    expect(ins.error?.code).toBe("42501");
    expect(ins.error?.message).toContain("permission denied");
    const old = new Date(Date.now() - 24 * 3600_000).toISOString();
    const upd = await me.db.schema("knowledge").from("ai_usage").update({ created_at: old }).eq("user_id", me.id).select("id");
    expect(upd.error?.code).toBe("42501");
    const del = await me.db.schema("knowledge").from("ai_usage").delete().eq("user_id", me.id).select("id");
    expect(del.error?.code).toBe("42501");
    expect(await countAll(me.id)).toBe(before);
    const { data: oldRows } = await serviceDb().schema("knowledge").from("ai_usage").select("id").eq("user_id", me.id).lt("created_at", new Date(Date.now() - 3600_000).toISOString());
    expect(oldRows).toEqual([]);
  });

  it("chat_logs 를 지워도 사용량(한도 기준)은 줄지 않는다", async () => {
    const logs = chatLogRepo(me.db);
    const id = await logs.insertPending({ userId: me.id, subjectId: subject.id, questionId: null, question: "q" });
    await aiUsageRepo(me.db).consume(BIG);
    const before = (await aiUsageRepo(me.db).timestampsSince(me.id, since())).length;
    await logs.remove(id);
    await me.db.schema("knowledge").from("chat_logs").delete().eq("user_id", me.id);
    const { data: left } = await serviceDb().schema("knowledge").from("chat_logs").select("id").eq("user_id", me.id);
    expect(left).toEqual([]);
    expect((await aiUsageRepo(me.db).timestampsSince(me.id, since())).length).toBe(before);
  });

  it("한도 2 로 세 번 부르면 used 1, 2 를 돌려주고 세 번째는 남기지 않고 null (ai_limit_exceeded)", async () => {
    const repo = aiUsageRepo(lim.db);
    expect(await repo.consume(2)).toMatchObject({ used: 1 });
    expect(await repo.consume(2)).toMatchObject({ used: 2 });
    expect(await repo.consume(2)).toBeNull();
    const raw = await lim.db.schema("knowledge").rpc("ai_usage_consume_counted", { p_limit: 2 });
    expect(raw.error).toMatchObject({ code: "P0001", message: "ai_limit_exceeded" });
    // 옛 함수(배포 창 동안 옛 앱용)도 같은 원장·같은 한도를 본다
    const old = await lim.db.schema("knowledge").rpc("ai_usage_consume", { p_limit: 2 });
    expect(old.error).toMatchObject({ code: "P0001", message: "ai_limit_exceeded" });
    expect(await countAll(lim.id)).toBe(2);
  });

  it("동시 5건(한도 2)은 2건만 성공한다 (사용자별 잠금)", async () => {
    const repo = aiUsageRepo(race.db);
    const results = await Promise.all(Array.from({ length: 5 }, () => repo.consume(2)));
    expect(results.filter((r) => r !== null).map((r) => r!.used).sort()).toEqual([1, 2]);
    expect(await countAll(race.id)).toBe(2);
  });

  it("비로그인(anon)·service role 호출은 거부된다", async () => {
    const a = await anon().schema("knowledge").rpc("ai_usage_consume", { p_limit: BIG });
    expect(a.error).not.toBeNull();
    const s = await serviceDb().schema("knowledge").rpc("ai_usage_consume", { p_limit: BIG });
    expect(s.error).not.toBeNull();
    for (const db of [anon(), serviceDb()]) {
      const r = await db.schema("knowledge").rpc("ai_usage_consume_counted", { p_limit: BIG });
      expect(r.error).not.toBeNull();
    }
  });
});
