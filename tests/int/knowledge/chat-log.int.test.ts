import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/shared/db/types";
import { chatLogRepo } from "@/contexts/knowledge/infrastructure/supabase/chat-log.repo";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** 스트리밍 챗봇의 "전달 전에 기록": 답 없이 먼저 남기고(차감) → 채우거나 지운다. 세션 클라이언트 + RLS own */
describe("knowledge chat_logs — pending · complete · remove", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let me: { db: Db; id: string };
  let other: { db: Db; id: string };

  beforeAll(async () => {
    subject = await tempSubject("public");
    const a = await userDb("chatlog-owner@test.local");
    const b = await userDb("chatlog-other@test.local");
    me = { db: a.db as unknown as Db, id: a.id };
    other = { db: b.db as unknown as Db, id: b.id };
  });
  afterAll(async () => {
    // beforeAll 이 중간에 실패해도 임시 과목은 반드시 지운다
    try {
      const ids = [me?.id, other?.id].filter((x): x is string => typeof x === "string");
      if (ids.length) await serviceDb().schema("knowledge").from("chat_logs").delete().in("user_id", ids);
    } finally {
      await subject?.cleanup();
    }
  });

  it("pending 은 답 없이 남고 한도에 잡힌다. complete 로 답·출처를 채운다", async () => {
    const repo = chatLogRepo(me.db);
    const since = new Date(Date.now() - 60_000).toISOString();
    const before = (await repo.timestampsSince(me.id, since)).length;
    const id = await repo.insertPending({ userId: me.id, subjectId: subject.id, questionId: null, question: "왜?" });
    expect((await repo.timestampsSince(me.id, since)).length).toBe(before + 1);
    const { data: pending } = await serviceDb().schema("knowledge").from("chat_logs").select("answer, sources").eq("id", id).single();
    expect(pending).toEqual({ answer: null, sources: [] });
    await repo.complete(id, { answer: "답", sources: [{ label: "책 p.5", page: 5 }] });
    const { data: done } = await serviceDb().schema("knowledge").from("chat_logs").select("answer, sources").eq("id", id).single();
    expect(done).toEqual({ answer: "답", sources: [{ label: "책 p.5", page: 5 }] });
  });

  it("remove 는 내 기록만 지운다 (남의 기록은 RLS 로 그대로)", async () => {
    const id = await chatLogRepo(me.db).insertPending({ userId: me.id, subjectId: subject.id, questionId: null, question: "q" });
    await chatLogRepo(other.db).remove(id);
    await chatLogRepo(other.db).complete(id, { answer: "남이 씀", sources: [] });
    const { data: still } = await serviceDb().schema("knowledge").from("chat_logs").select("answer").eq("id", id).single();
    expect(still).toEqual({ answer: null });
    await chatLogRepo(me.db).remove(id);
    const { data: gone } = await serviceDb().schema("knowledge").from("chat_logs").select("id").eq("id", id);
    expect(gone).toEqual([]);
  });

  it("없는 과목이면 pending 이 실패한다 (FK) → 스트림은 모델을 부르지 않는다", async () => {
    await expect(chatLogRepo(me.db).insertPending({ userId: me.id, subjectId: randomUUID(), questionId: null, question: "q" })).rejects.toThrow();
  });
});
