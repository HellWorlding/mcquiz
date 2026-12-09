import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** learning.subject_activity: 모의고사 응시(시작·제출)도 last_at 에 들어가고, weak_count·attempt_count 는 풀이·저장함만 센다 */
describe("learning.subject_activity 응시 포함", () => {
  let subj: Awaited<ReturnType<typeof tempSubject>>;
  let qs: string[];
  let me: Awaited<ReturnType<typeof userDb>>;
  let other: Awaited<ReturnType<typeof userDb>>;

  const activity = async (u: typeof me) => {
    const { data, error } = await u.db.schema("learning").rpc("subject_activity", {});
    if (error) throw error;
    return (data ?? []).find((r) => r.subject_id === subj.id);
  };

  beforeAll(async () => {
    subj = await tempSubject("public");
    const cat = serviceDb().schema("catalog");
    const set = await cat.from("question_sets").insert({ subject_id: subj.id, title: "활동" }).select("id").single();
    if (set.error) throw set.error;
    const rows = [0, 1].map((i) => ({ set_id: set.data.id, subject_id: subj.id, ord: i, prompt: `문항 ${i + 1}`, correct_choice: 1 }));
    const q = await cat.from("questions").insert(rows).select("id, ord").order("ord");
    if (q.error) throw q.error;
    qs = q.data.map((r) => r.id);
    me = await userDb("activity-me@test.local");
    other = await userDb("activity-other@test.local");
  });
  afterAll(async () => {
    await subj?.cleanup();
  });

  it("풀이 기록 없이 응시만 시작해도 last_at 이 있고 weak·attempt 는 0", async () => {
    expect(await activity(me)).toBeUndefined();
    const start = await me.db.schema("learning").rpc("exam_start", {
      p_subject: subj.id,
      p_title: "모의고사",
      p_paper_kind: "fixed",
      p_paper_ref: { set_id: randomUUID() } as never,
      p_question_ids: qs,
      p_duration_sec: 300,
    });
    expect(start.error).toBeNull();
    const row = await activity(me);
    expect(row?.last_at).not.toBeNull();
    expect(Number(row?.weak_count)).toBe(0);
    expect(Number(row?.attempt_count)).toBe(0);
  });

  it("다른 사용자의 응시는 보이지 않는다", async () => {
    expect(await activity(other)).toBeUndefined();
  });

  it("풀이 기록 기반 weak_count·attempt_count 는 그대로", async () => {
    const ins = await serviceDb().schema("learning").from("attempts").insert({ user_id: other.id, question_id: qs[0], selected_ord: 2, is_correct: false }).select("id");
    expect(ins.error).toBeNull();
    const row = await activity(other);
    expect(Number(row?.weak_count)).toBe(1);
    expect(Number(row?.attempt_count)).toBe(1);
    expect(row?.last_at).not.toBeNull();
  });
});
