import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeLearningApi } from "@/contexts/learning/server";
import type { LearningApi } from "@/contexts/learning";
import { statsReadModel } from "@/contexts/learning/infrastructure/supabase/stats.repo";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** 풀이 기록 있음 읽기: 풀이·표시·메모·모의고사 답안 중 하나라도 본인 행이 있으면 true, 남의 기록은 보이지 않는다 */
describe("learning 풀이 기록 읽기 (사용자 생성 8)", () => {
  let subject: Awaited<ReturnType<typeof tempSubject>>;
  let ids: string[] = [];
  let a: LearningApi;
  let b: LearningApi;
  let aId = "";
  let bId = "";

  const apiFor = (u: Awaited<ReturnType<typeof userDb>>, email: string) => {
    const user: CurrentUser = { id: u.id, email, displayName: null, isAdmin: false, aiLimit: null };
    return makeLearningApi(u.db, user, { catalog: makeCatalogApi(u.db, user) });
  };

  beforeAll(async () => {
    subject = await tempSubject("public");
    const set = await serviceDb().schema("catalog").from("question_sets").insert({ subject_id: subject.id, title: "기록 읽기" }).select("id").single();
    if (set.error) throw set.error;
    const q = await serviceDb()
      .schema("catalog")
      .from("questions")
      .insert(Array.from({ length: 5 }, (_, i) => ({ subject_id: subject.id, set_id: set.data.id, ord: i, prompt: `문항 ${i + 1}`, correct_choice: 1 })))
      .select("id, ord")
      .order("ord");
    if (q.error) throw q.error;
    ids = q.data.map((r) => r.id);
    // 풀이 기록은 고른 ord 가 그 문항의 선지여야 한다 (MA4)
    const ch = await serviceDb().schema("catalog").from("choices").insert(ids.flatMap((question_id) => [1, 2].map((ord) => ({ question_id, ord, text: `선지 ${ord}`, is_correct: ord === 1 }))));
    if (ch.error) throw ch.error;
    const ua = await userDb("records-a@test.local");
    const ub = await userDb("records-b@test.local");
    aId = ua.id;
    bId = ub.id;
    a = apiFor(ua, "records-a@test.local");
    b = apiFor(ub, "records-b@test.local");

    const r1 = await a.recordAttempt({ questionId: ids[0], selectedOrds: [1], confused: false, elapsedSec: 3 });
    expect(r1.ok).toBe(true);
    expect((await a.markSaved(ids[1], true)).ok).toBe(true);
    expect((await a.saveNote(ids[2], "메모")).ok).toBe(true);
    // 모의고사 답안: 응시를 시작하고 5번째 문항에 답한다
    const sit = await a.startExam({ subjectId: subject.id, setId: set.data.id, durationSec: 300 });
    if (!sit.ok) throw new Error(sit.error);
    expect((await a.saveExamAnswer({ sittingId: sit.data.sittingId, questionId: ids[4], selectedOrds: [1] })).ok).toBe(true);
  });
  afterAll(async () => {
    await subject?.cleanup();
  });

  it("A: 기록 있는 문항만 true", async () => {
    const r = await a.hasRecords(ids);
    if (!r.ok) throw new Error(r.error);
    expect(r.data[ids[0]]).toBe(true);
    expect(r.data[ids[1]]).toBe(true);
    expect(r.data[ids[2]]).toBe(true);
    expect(r.data[ids[3]]).toBe(false);
    expect(r.data[ids[4]]).toBe(true);
  });
  it("B: 남의 기록은 보이지 않는다", async () => {
    const r = await b.hasRecords(ids);
    if (!r.ok) throw new Error(r.error);
    expect(Object.values(r.data).every((v) => v === false)).toBe(true);
    expect(Object.keys(r.data)).toHaveLength(5);
  });
  it("service role 로 지정 사용자 범위: B 의 기록은 A 범위에 섞이지 않는다", async () => {
    const sit = await b.startExam({ subjectId: subject.id, setId: (await serviceDb().schema("catalog").from("questions").select("set_id").eq("id", ids[0]).single()).data!.set_id!, durationSec: 300 });
    if (!sit.ok) throw new Error(sit.error);
    await b.saveExamAnswer({ sittingId: sit.data.sittingId, questionId: ids[3], selectedOrds: [1] });
    await b.markSaved(ids[3], true);
    const asA = await statsReadModel(serviceDb(), aId).recordedQuestionIds(ids);
    expect(asA.has(ids[3])).toBe(false);
    expect([...asA].sort()).toEqual([ids[0], ids[1], ids[2], ids[4]].sort());
    const asB = await statsReadModel(serviceDb(), bId).recordedQuestionIds(ids);
    expect([...asB].sort()).toEqual([ids[3]]);
  });
});
