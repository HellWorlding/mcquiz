import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Json } from "@/shared/db/database.types";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 주소 4/4 (20261230112356_answered_sessions, learning.session_has_answer): 풀이 화면을 열 때 세션을 만들므로 답 0개 세션이 생긴다.
 * practice_overview 의 "이어서 풀기"(sessions)·진행(progress)은 답한 문항이 하나라도 있는 세션만 보여 주고,
 * 10개 제한보다 먼저 걸러 빈 세션이 진짜 이어 풀 세션을 밀어내지 않는다.
 */
type Db = Awaited<ReturnType<typeof userDb>>["db"];
type Overview = { progress: { session_id: string }[]; sessions: { id: string; title: string }[] };

describe("practice_overview: 답 0개 세션은 이어서 풀기에 나오지 않는다", () => {
  const admin = serviceDb();
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let other: Awaited<ReturnType<typeof tempSubject>>;
  let me: { db: Db; id: string };
  const q: Record<string, string> = {};
  const ids: Record<string, string> = {};

  const must = <T,>(r: { data: T; error: unknown }): NonNullable<T> => {
    if (r.error) throw r.error;
    return r.data as NonNullable<T>;
  };

  async function question(subjectId: string, key: string, ord: number) {
    const cat = admin.schema("catalog");
    const set = must(await cat.from("question_sets").insert({ subject_id: subjectId, title: `가상 세트 ${key} ${tag}` }).select("id").single());
    q[key] = must(await cat.from("questions").insert({ subject_id: subjectId, set_id: set.id, ord, prompt: `지어낸 문항 ${key} ${tag}`, correct_choice: 1 }).select("id").single()).id;
  }

  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

  beforeAll(async () => {
    subject = await tempSubject("public");
    other = await tempSubject("public");
    me = await userDb(`po-empty-${tag}@example.com`);
    await question(subject.id, "a", 1);
    await question(subject.id, "b", 2);
    await question(other.id, "x", 1);

    const ses = (title: string, questionIds: string[], answers: NonNullable<Json>, min: number) => ({
      user_id: me.id,
      subject_id: subject.id,
      title,
      question_ids: questionIds,
      position: 0,
      answers,
      finished: false,
      updated_at: minutesAgo(min),
    });
    const rows = [
      // 답한 세션은 가장 오래됐다 — 뒤의 빈 세션 11개가 더 최근이어도 목록에 남아야 한다
      ses("새 모양 답", [q.a, q.b], { [q.a]: { selectedOrds: [1], isCorrect: true, confused: false, elapsedSec: 3 } }, 100),
      ses("옛 모양 답", [q.a, q.b], { [q.b]: { selectedOrd: 2 } }, 99),
      // 다른 과목 문항(진행 행이 없는 문항)에만 답해도 답한 세션이다 — 문항 종류·과목을 보지 않는다
      ses("다른 과목 문항만 답", [q.a, q.x], { [q.x]: { selectedOrds: [1] } }, 98),
      ses("시간만", [q.a, q.b], { [q.a]: { selectedOrds: [], isCorrect: null, confused: false, elapsedSec: 40 } }, 3),
      ses("헷갈림만", [q.a, q.b], { [q.a]: { selectedOrds: [], isCorrect: null, confused: true, elapsedSec: 0 } }, 2),
      // 옛 모양의 null 은 답이 아니다. 객체가 아닌 답 문서도 오류 없이 답 0개로 본다
      ses("옛 모양 null", [q.a, q.b], { [q.a]: { selectedOrd: null } }, 2),
      ses("배열 답 문서", [q.a, q.b], [{ selectedOrds: [1] }], 2),
      ses("글자 답 문서", [q.a, q.b], "x", 2),
      ...Array.from({ length: 11 }, (_, i) => ses(`빈 세션 ${i}`, [q.a, q.b], {}, 1)),
    ];
    const inserted = must(await admin.schema("learning").from("quiz_sessions").insert(rows).select("id, title"));
    for (const r of inserted) ids[r.title] = r.id;
  });

  afterAll(async () => {
    if (me?.id) await admin.schema("learning").from("quiz_sessions").delete().eq("user_id", me.id);
    await Promise.all([subject?.cleanup(), other?.cleanup()]);
  });

  it("답한 세션만 최근 순으로, 빈 세션이 10개 제한을 차지하지 않는다", async () => {
    const r = await me.db.schema("learning").rpc("practice_overview", { p_subject: subject.id });
    expect(r.error).toBeNull();
    const o = r.data as unknown as Overview;
    expect(o.sessions.map((s) => s.title)).toEqual(["다른 과목 문항만 답", "옛 모양 답", "새 모양 답"]);
    // 진행도 답한 세션만
    const answered = new Set([ids["새 모양 답"], ids["옛 모양 답"], ids["다른 과목 문항만 답"]]);
    expect(o.progress.length).toBeGreaterThan(0);
    expect(o.progress.every((p) => answered.has(p.session_id))).toBe(true);
  });

  it("빈 세션에 답 하나를 저장하면 목록에 나온다", async () => {
    const id = ids["빈 세션 0"];
    must(await me.db.schema("learning").from("quiz_sessions").update({ answers: { [q.b]: { selectedOrds: [3] } }, updated_at: new Date().toISOString() }).eq("id", id).select("id"));
    const r = await me.db.schema("learning").rpc("practice_overview", { p_subject: subject.id });
    expect(r.error).toBeNull();
    const o = r.data as unknown as Overview;
    expect(o.sessions[0]?.id).toBe(id);
    expect(o.sessions).toHaveLength(4);
  });
});
