import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 모의고사 응시·답안 (ME3·ME4·ME5·ME6·ME12): 본인만 읽고, 쓰기는 exam_start / exam_answer / exam_submit 함수로만.
 * 생성 타입(database.types.ts)에 아직 테이블이 없어 타입 없는 클라이언트로 부른다.
 */
type Raw = SupabaseClient;
const raw = (c: unknown) => c as Raw;

describe("learning 모의고사 응시·답안", () => {
  let pub: Awaited<ReturnType<typeof tempSubject>>;
  let restricted: Awaited<ReturnType<typeof tempSubject>>;
  let owner: Raw;
  let other: Raw;
  let ownerId: string;
  const admin = () => raw(serviceDb()).schema("learning");

  beforeAll(async () => {
    pub = await tempSubject("public");
    restricted = await tempSubject("restricted");
    const o = await userDb("exam-owner@test.local");
    const x = await userDb("exam-other@test.local");
    owner = raw(o.db);
    other = raw(x.db);
    ownerId = o.id;
  });
  afterAll(async () => {
    await pub?.cleanup();
    await restricted?.cleanup();
  });

  const start = async (db: Raw, opts: { subject?: string; ref?: unknown; ids?: string[]; duration?: number } = {}) =>
    db.schema("learning").rpc("exam_start", {
      p_subject: opts.subject ?? pub.id,
      p_title: "모의고사",
      p_paper_kind: "fixed",
      p_paper_ref: opts.ref ?? { set_id: randomUUID() },
      p_question_ids: opts.ids ?? [randomUUID(), randomUUID(), randomUUID()],
      p_duration_sec: opts.duration ?? 300,
    });
  const started = async (opts: { ids?: string[] } = {}) => {
    const ids = opts.ids ?? [randomUUID(), randomUUID(), randomUUID()];
    const { data, error } = await start(owner, { ids });
    if (error) throw error;
    return { id: data as string, ids };
  };
  const answer = (db: Raw, sitting: string, question: string, ord: number | null, confused = false) =>
    db.schema("learning").rpc("exam_answer", { p_sitting: sitting, p_question: question, p_ord: ord, p_confused: confused });
  const submit = (db: Raw, sitting: string, reason: string, results: { question_id: string; is_correct: boolean }[], correct: number) =>
    db.schema("learning").rpc("exam_submit", { p_sitting: sitting, p_reason: reason, p_results: results, p_correct: correct, p_score: { correct, total: 3 } });
  const answers = async (sitting: string) => {
    const { data, error } = await admin().from("exam_answers").select("question_id, selected_ord, confused, is_correct").eq("sitting_id", sitting).order("answered_at");
    if (error) throw error;
    return data;
  };
  const sitting = async (id: string) => {
    const { data, error } = await admin().from("exam_sittings").select("*").eq("id", id).single();
    if (error) throw error;
    return data;
  };
  /** 테스트 전용: 시작 시각을 과거로 옮겨 마감을 지나게 한다 */
  const backdate = async (id: string, secondsAgo: number) => {
    const { error } = await admin().from("exam_sittings").update({ started_at: new Date(Date.now() - secondsAgo * 1000).toISOString() }).eq("id", id);
    if (error) throw error;
  };

  describe("RLS (ME12)", () => {
    it("본인은 읽고, 다른 사용자는 응시·답안 0행", async () => {
      const s = await started();
      expect((await answer(owner, s.id, s.ids[0], 2)).error).toBeNull();
      const mine = await owner.schema("learning").from("exam_sittings").select("id, user_id").eq("id", s.id);
      expect(mine.data).toEqual([{ id: s.id, user_id: ownerId }]);
      expect((await owner.schema("learning").from("exam_answers").select("question_id").eq("sitting_id", s.id)).data).toHaveLength(1);
      const theirs = await other.schema("learning").from("exam_sittings").select("id").eq("id", s.id);
      expect(theirs.error).toBeNull();
      expect(theirs.data).toEqual([]);
      expect((await other.schema("learning").from("exam_answers").select("question_id").eq("sitting_id", s.id)).data).toEqual([]);
    });

    it("직접 insert/update/delete 는 본인이어도 거부된다 (시작 시각·마감 불변, ME3)", async () => {
      const s = await started();
      await answer(owner, s.id, s.ids[0], 1);
      const before = await sitting(s.id);
      const t = owner.schema("learning");
      expect((await t.from("exam_sittings").insert({ user_id: ownerId, subject_id: pub.id, title: "x", paper_kind: "fixed", question_ids: [randomUUID()], duration_sec: 300, total: 1 })).error).not.toBeNull();
      expect((await t.from("exam_sittings").update({ started_at: new Date(0).toISOString(), duration_sec: 10800 }).eq("id", s.id)).error).not.toBeNull();
      expect((await t.from("exam_sittings").delete().eq("id", s.id)).error).not.toBeNull();
      expect((await t.from("exam_answers").insert({ sitting_id: s.id, question_id: s.ids[1], selected_ord: 1 })).error).not.toBeNull();
      expect((await t.from("exam_answers").update({ is_correct: true }).eq("sitting_id", s.id)).error).not.toBeNull();
      expect((await t.from("exam_answers").delete().eq("sitting_id", s.id)).error).not.toBeNull();
      expect((await other.schema("learning").from("exam_sittings").update({ title: "y" }).eq("id", s.id)).error).not.toBeNull();
      expect(await sitting(s.id)).toEqual(before);
      expect(await answers(s.id)).toEqual([{ question_id: s.ids[0], selected_ord: 1, confused: false, is_correct: null }]);
    });

    it("다른 사용자는 남의 응시에 답안 저장·제출을 할 수 없다", async () => {
      const s = await started();
      expect((await answer(other, s.id, s.ids[0], 1)).error?.message).toContain("응시를 찾을 수 없습니다");
      expect((await submit(other, s.id, "manual", [], 0)).error?.message).toContain("응시를 찾을 수 없습니다");
      expect((await sitting(s.id)).submitted_at).toBeNull();
      expect(await answers(s.id)).toEqual([]);
    });
  });

  describe("exam_start", () => {
    it("읽을 수 없는 제한 과목이면 실패", async () => {
      const { data, error } = await start(owner, { subject: restricted.id });
      expect(data).toBeNull();
      expect(error?.message).toContain("시작할 수 없습니다");
    });

    it("서버 시각·total 을 정하고, 같은 paper_ref 미제출 응시가 있으면 같은 id", async () => {
      const ref = { set_id: randomUUID() };
      const a = await start(owner, { ref });
      const b = await start(owner, { ref, ids: [randomUUID()] });
      expect(a.error).toBeNull();
      expect(b.data).toBe(a.data);
      const row = await sitting(a.data as string);
      expect(row).toMatchObject({ user_id: ownerId, subject_id: pub.id, total: 3, submitted_at: null, submit_reason: null, correct_count: null });
      expect(Math.abs(Date.parse(row.started_at) - Date.now())).toBeLessThan(60_000);
      const c = await start(owner, { ref: { set_id: randomUUID() } });
      expect(c.data).not.toBe(a.data);
      await submit(owner, a.data as string, "manual", [], 0);
      const d = await start(owner, { ref });
      expect(d.data).not.toBe(a.data);
    });

    it("시험지에 같은 문항 id 가 두 번 있으면 거부", async () => {
      const q = randomUUID();
      const { data, error } = await start(owner, { ids: [q, randomUUID(), q] });
      expect(data).toBeNull();
      expect(error?.message).toContain("같은 문항");
    });

    it("시험 시간이 300~10800 초 · 300 배수가 아니면 거부", async () => {
      expect((await start(owner, { duration: 299 })).error).not.toBeNull();
      expect((await start(owner, { duration: 310 })).error).not.toBeNull();
      expect((await start(owner, { duration: 11100 })).error).not.toBeNull();
    });
  });

  describe("exam_answer (ME4)", () => {
    it("정상 저장은 upsert — 다시 고르면 바뀐다, null 이면 선택 해제", async () => {
      const s = await started();
      expect((await answer(owner, s.id, s.ids[0], 2)).error).toBeNull();
      expect((await answer(owner, s.id, s.ids[0], 4, true)).error).toBeNull();
      expect(await answers(s.id)).toEqual([{ question_id: s.ids[0], selected_ord: 4, confused: true, is_correct: null }]);
      expect((await answer(owner, s.id, s.ids[0], null)).error).toBeNull();
      expect(await answers(s.id)).toEqual([{ question_id: s.ids[0], selected_ord: null, confused: false, is_correct: null }]);
    });

    it("시험지 밖 문항은 거부", async () => {
      const s = await started();
      expect((await answer(owner, s.id, randomUUID(), 1)).error?.message).toContain("시험지에 없는 문항");
      expect(await answers(s.id)).toEqual([]);
    });

    it("선지 ord 0·6 은 거부되고 기존 답안은 그대로", async () => {
      const s = await started();
      await answer(owner, s.id, s.ids[0], 3);
      expect((await answer(owner, s.id, s.ids[0], 0)).error?.message).toContain("1~5");
      expect((await answer(owner, s.id, s.ids[0], 6)).error?.message).toContain("1~5");
      expect(await answers(s.id)).toEqual([{ question_id: s.ids[0], selected_ord: 3, confused: false, is_correct: null }]);
    });

    it("제출 뒤에는 거부", async () => {
      const s = await started();
      await answer(owner, s.id, s.ids[0], 1);
      expect((await submit(owner, s.id, "manual", [], 0)).error).toBeNull();
      expect((await answer(owner, s.id, s.ids[0], 2)).error?.message).toContain("이미 제출");
      expect((await answers(s.id))[0].selected_ord).toBe(1);
    });

    it("마감 + 5초 유예가 지나면 거부, 유예 안이면 저장", async () => {
      const s = await started();
      await answer(owner, s.id, s.ids[0], 1);
      await backdate(s.id, 302);
      expect((await answer(owner, s.id, s.ids[1], 2)).error).toBeNull();
      await backdate(s.id, 320);
      expect((await answer(owner, s.id, s.ids[0], 3)).error?.message).toContain("시간이 끝났습니다");
      expect(await answers(s.id)).toEqual([
        { question_id: s.ids[0], selected_ord: 1, confused: false, is_correct: null },
        { question_id: s.ids[1], selected_ord: 2, confused: false, is_correct: null },
      ]);
    });
  });

  describe("exam_submit (ME5·ME6)", () => {
    it("한 번만 확정 — 두 번째 호출은 첫 결과 그대로 돌려주고 아무것도 바꾸지 않는다", async () => {
      const s = await started();
      await answer(owner, s.id, s.ids[0], 1);
      await answer(owner, s.id, s.ids[1], 2);
      const first = await submit(owner, s.id, "manual", [
        { question_id: s.ids[0], is_correct: true },
        { question_id: s.ids[1], is_correct: false },
        { question_id: s.ids[2], is_correct: false },
      ], 1);
      expect(first.error).toBeNull();
      expect(first.data).toMatchObject({ id: s.id, submit_reason: "manual", correct_count: 1, score: { correct: 1, total: 3 } });
      expect(first.data.submitted_at).not.toBeNull();
      expect(await answers(s.id)).toEqual([
        { question_id: s.ids[0], selected_ord: 1, confused: false, is_correct: true },
        { question_id: s.ids[1], selected_ord: 2, confused: false, is_correct: false },
      ]);

      const second = await submit(owner, s.id, "timeout", [{ question_id: s.ids[1], is_correct: true }], 2);
      expect(second.error).toBeNull();
      expect(second.data).toEqual(first.data);
      expect((await sitting(s.id)).correct_count).toBe(1);
      expect((await answers(s.id))[1].is_correct).toBe(false);
    });

    it("timeout 이면 submitted_at = 마감(started_at + duration_sec)", async () => {
      const s = await started();
      await backdate(s.id, 1000);
      const { data, error } = await submit(owner, s.id, "timeout", [], 0);
      expect(error).toBeNull();
      expect(data.submit_reason).toBe("timeout");
      expect(Date.parse(data.submitted_at)).toBe(Date.parse(data.started_at) + 300_000);
    });

    it("마감 + 유예가 지난 응시를 manual 로 제출해도 timeout·마감 시각으로 확정", async () => {
      const s = await started();
      await backdate(s.id, 320);
      const { data, error } = await submit(owner, s.id, "manual", [], 0);
      expect(error).toBeNull();
      expect(data.submit_reason).toBe("timeout");
      expect(Date.parse(data.submitted_at)).toBe(Date.parse(data.started_at) + 300_000);
    });

    it("사유가 manual·timeout 이 아니면 거부", async () => {
      const s = await started();
      expect((await submit(owner, s.id, "other", [], 0)).error).not.toBeNull();
      expect((await sitting(s.id)).submitted_at).toBeNull();
    });
  });
});
