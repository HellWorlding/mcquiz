import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { examRepo } from "@/contexts/learning/infrastructure/supabase/exam.repo";
import { readFileSync } from "node:fs";
import { serviceDb, tempSubject, userDb } from "../helpers";
import { sql } from "../authoring/_psql";

/**
 * 모의고사 응시·답안 (ME3·ME4·ME5·ME6·ME12): 본인만 읽고, 쓰기는 exam_start / exam_answer / exam_submit 함수로만.
 * 채점은 exam_submit 안에서 catalog 정답으로 한다. 생성 타입에 아직 테이블이 없어 타입 없는 클라이언트로 부른다.
 */
type Raw = SupabaseClient;
const raw = (c: unknown) => c as Raw;

/** service role 로 과목에 세트 하나와 문항 n개(선지 4개, 정답 = correct[i], 없으면 ord 1)를 넣고 id 를 돌려준다 */
async function seedQuestions(subjectId: string, n: number, correct: number[][] = []) {
  const cat = serviceDb().schema("catalog");
  const set = await cat.from("question_sets").insert({ subject_id: subjectId, title: "모의" }).select("id").single();
  if (set.error) throw set.error;
  const key = (i: number) => correct[i] ?? [1];
  const rows = Array.from({ length: n }, (_, i) => ({ set_id: set.data.id, subject_id: subjectId, ord: i, prompt: `문항 ${i + 1}`, correct_choice: key(i).length === 1 ? key(i)[0] : null }));
  const q = await cat.from("questions").insert(rows).select("id, ord").order("ord");
  if (q.error) throw q.error;
  const ch = await cat.from("choices").insert(q.data.flatMap((r, i) => [1, 2, 3, 4].map((ord) => ({ question_id: r.id, ord, text: `선지 ${ord}`, is_correct: key(i).includes(ord) }))));
  if (ch.error) throw ch.error;
  return q.data.map((r) => r.id);
}

describe("learning 모의고사 응시·답안", () => {
  let pub: Awaited<ReturnType<typeof tempSubject>>;
  let restricted: Awaited<ReturnType<typeof tempSubject>>;
  let owner: Raw;
  let ownerTyped: Awaited<ReturnType<typeof userDb>>["db"];
  let owner2: Raw;
  let other: Raw;
  let ownerId: string;
  let qs: string[];
  let foreignQ: string;
  const admin = () => raw(serviceDb()).schema("learning");

  beforeAll(async () => {
    pub = await tempSubject("public");
    restricted = await tempSubject("restricted");
    qs = await seedQuestions(pub.id, 3);
    [foreignQ] = await seedQuestions(restricted.id, 1);
    const o = await userDb("exam-owner@test.local");
    owner = raw(o.db);
    ownerTyped = o.db;
    ownerId = o.id;
    owner2 = raw((await userDb("exam-owner@test.local")).db);
    other = raw((await userDb("exam-other@test.local")).db);
  });
  afterAll(async () => {
    await pub?.cleanup();
    await restricted?.cleanup();
  });

  const start = async (db: Raw, opts: { subject?: string; ref?: unknown; ids?: (string | null)[]; duration?: number } = {}) =>
    db.schema("learning").rpc("exam_start", {
      p_subject: opts.subject ?? pub.id,
      p_title: "모의고사",
      p_paper_kind: "fixed",
      p_paper_ref: opts.ref ?? { set_id: randomUUID() },
      p_question_ids: opts.ids ?? qs,
      p_duration_sec: opts.duration ?? 300,
    });
  /** 응시를 시작하고, ord 를 주면 첫 문항에 그 답을 저장해 둔다 */
  const started = async (firstOrd?: number) => {
    const { data, error } = await start(owner);
    if (error) throw error;
    if (firstOrd !== undefined) {
      const saved = await answer(owner, data as string, qs[0], firstOrd);
      if (saved.error) throw saved.error;
    }
    return data as string;
  };
  /** 새 서명 exam_answer(p_ords). 숫자 하나는 [그 ord], null 은 빈 목록(선택 해제) */
  const answer = (db: Raw, sitting: string, question: string, ord: number | number[] | null, confused?: boolean) =>
    db.schema("learning").rpc("exam_answer", { p_sitting: sitting, p_question: question, p_ords: ord === null ? [] : [ord].flat(), ...(confused === undefined ? {} : { p_confused: confused }) });
  const submit = (db: Raw, sitting: string, reason = "manual") => db.schema("learning").rpc("exam_submit", { p_sitting: sitting, p_reason: reason });
  const answers = async (sitting: string, cols = "question_id, selected_ord, confused, is_correct, answered_at") => {
    const { data, error } = await admin().from("exam_answers").select(cols).eq("sitting_id", sitting).order("answered_at");
    if (error) throw error;
    return data as unknown as Record<string, unknown>[];
  };
  const brief = (sitting: string) => answers(sitting, "question_id, selected_ord, confused, is_correct");
  const choicesOf = async (sitting: string, question: string) => {
    const { data, error } = await admin().from("exam_answer_choices").select("ord").eq("sitting_id", sitting).eq("question_id", question).order("ord");
    if (error) throw error;
    return (data as { ord: number }[]).map((r) => r.ord);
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
  const deadline = (row: { started_at: string; duration_sec: number }) => Date.parse(row.started_at) + row.duration_sec * 1000;
  /** 만료 뒤 재시작: 오류 없이 기존과 다른 새 id 이고, 그 응시는 미제출 */
  const expectRestarted = async (res: { data: unknown; error: unknown }, oldId: string) => {
    expect(res.error).toBeNull();
    expect(typeof res.data).toBe("string");
    expect(res.data).not.toBe(oldId);
    expect((await sitting(res.data as string)).submitted_at).toBeNull();
  };

  describe("RLS (ME12)", () => {
    it("본인은 읽고, 다른 사용자는 응시·답안 0행", async () => {
      const s = await started();
      expect((await answer(owner, s, qs[0], 2)).error).toBeNull();
      expect((await owner.schema("learning").from("exam_sittings").select("id, user_id").eq("id", s)).data).toEqual([{ id: s, user_id: ownerId }]);
      expect((await owner.schema("learning").from("exam_answers").select("question_id").eq("sitting_id", s)).data).toHaveLength(1);
      expect((await other.schema("learning").from("exam_sittings").select("id").eq("id", s)).data).toEqual([]);
      expect((await other.schema("learning").from("exam_answers").select("question_id").eq("sitting_id", s)).data).toEqual([]);
    });

    it("직접 insert/update/delete 는 본인이어도 거부된다 (시작 시각·마감 불변, ME3)", async () => {
      const s = await started(1);
      const before = await sitting(s);
      const t = owner.schema("learning");
      expect((await t.from("exam_sittings").insert({ user_id: ownerId, subject_id: pub.id, title: "x", paper_kind: "fixed", question_ids: qs, duration_sec: 300, total: 3 })).error).not.toBeNull();
      expect((await t.from("exam_sittings").update({ started_at: new Date(0).toISOString(), duration_sec: 10800 }).eq("id", s)).error).not.toBeNull();
      expect((await t.from("exam_sittings").delete().eq("id", s)).error).not.toBeNull();
      expect((await t.from("exam_answers").insert({ sitting_id: s, question_id: qs[1], selected_ord: 1 })).error).not.toBeNull();
      expect((await t.from("exam_answers").update({ is_correct: true }).eq("sitting_id", s)).error).not.toBeNull();
      expect((await t.from("exam_answers").delete().eq("sitting_id", s)).error).not.toBeNull();
      expect((await t.from("exam_answer_choices").insert({ sitting_id: s, question_id: qs[0], ord: 2 })).error).not.toBeNull();
      expect((await t.from("exam_answer_choices").delete().eq("sitting_id", s)).error).not.toBeNull();
      expect((await other.schema("learning").from("exam_sittings").update({ title: "y" }).eq("id", s)).error).not.toBeNull();
      expect(await sitting(s)).toEqual(before);
      expect(await brief(s)).toEqual([{ question_id: qs[0], selected_ord: 1, confused: false, is_correct: null }]);
    });

    it("다른 사용자는 남의 응시에 답안 저장·제출을 할 수 없다", async () => {
      const s = await started();
      expect((await answer(other, s, qs[0], 1)).error?.message).toContain("응시를 찾을 수 없습니다");
      expect((await submit(other, s)).error?.message).toContain("응시를 찾을 수 없습니다");
      expect((await sitting(s)).submitted_at).toBeNull();
      expect(await answers(s)).toEqual([]);
    });
  });

  describe("exam_start", () => {
    it("읽을 수 없는 제한 과목이면 실패", async () => {
      const { data, error } = await start(owner, { subject: restricted.id, ids: [foreignQ] });
      expect(data).toBeNull();
      expect(error?.message).toContain("시작할 수 없습니다");
    });

    it("서버 시각·total 을 정하고, 같은 paper_ref 미제출 응시가 있으면 같은 id", async () => {
      const ref = { set_id: randomUUID() };
      const a = await start(owner, { ref });
      const b = await start(owner, { ref, ids: [qs[0]] });
      expect(a.error).toBeNull();
      expect(b.data).toBe(a.data);
      const row = await sitting(a.data as string);
      expect(row).toMatchObject({ user_id: ownerId, subject_id: pub.id, total: 3, submitted_at: null, submit_reason: null, correct_count: null });
      expect(Math.abs(Date.parse(row.started_at) - Date.now())).toBeLessThan(60_000);
      expect((await start(owner, { ref: { set_id: randomUUID() } })).data).not.toBe(a.data);
      await submit(owner, a.data as string);
      expect((await start(owner, { ref })).data).not.toBe(a.data);
    });

    it("같은 paper_ref 미제출 응시가 마감 + 유예를 지났으면 timeout 확정하고 새 id (ME6)", async () => {
      const ref = { set_id: randomUUID() };
      const a = (await start(owner, { ref })).data as string;
      await answer(owner, a, qs[0], 1);
      await backdate(a, 320);
      await expectRestarted(await start(owner, { ref }), a);
      const old = await sitting(a);
      expect(old).toMatchObject({ submit_reason: "timeout", correct_count: 1 });
      expect(Date.parse(old.submitted_at)).toBe(deadline(old));
    });

    it("응시 중 문항이 삭제돼도 같은 paper_ref 로 시작하면 기존 id (ME7)", async () => {
      const [extra] = await seedQuestions(pub.id, 1);
      const ref = { set_id: randomUUID() };
      const a = (await start(owner, { ref, ids: [qs[0], extra] })).data as string;
      expect((await serviceDb().schema("catalog").from("questions").delete().eq("id", extra)).error).toBeNull();
      expect((await serviceDb().schema("catalog").from("questions").select("id").eq("id", extra)).data).toEqual([]);
      expect((await start(owner, { ref, ids: [qs[0], extra] })).data).toBe(a);
    });

    it("중복 id · NULL 원소 · 다른 과목 문항이 있으면 거부", async () => {
      expect((await start(owner, { ids: [qs[0], qs[1], qs[0]] })).error?.message).toContain("같은 문항");
      expect((await start(owner, { ids: [qs[0], null] })).error?.message).toContain("빈 문항");
      expect((await start(owner, { ids: [qs[0], foreignQ] })).error?.message).toContain("이 과목 문항이 아닌");
      expect((await start(owner, { ids: [qs[0], randomUUID()] })).error?.message).toContain("이 과목 문항이 아닌");
    });

    it("시험 시간이 300~10800 초 · 300 배수가 아니면 거부", async () => {
      for (const duration of [299, 310, 11100]) expect((await start(owner, { duration })).error).not.toBeNull();
    });
  });

  describe("exam_answer (ME4)", () => {
    it("정상 저장은 upsert — 다시 고르면 바뀌고, confused 를 안 보내면 유지, null ord 는 헷갈림만 남긴다", async () => {
      const s = await started();
      expect((await answer(owner, s, qs[0], 2)).error).toBeNull();
      expect((await answer(owner, s, qs[0], 4, true)).error).toBeNull();
      expect(await brief(s)).toEqual([{ question_id: qs[0], selected_ord: 4, confused: true, is_correct: null }]);
      expect((await answer(owner, s, qs[0], null)).error).toBeNull();
      expect(await brief(s)).toEqual([{ question_id: qs[0], selected_ord: null, confused: true, is_correct: null }]);
      expect((await answer(owner, s, qs[0], 1, false)).error).toBeNull();
      expect(await brief(s)).toEqual([{ question_id: qs[0], selected_ord: 1, confused: false, is_correct: null }]);
    });

    it("시험지 밖 문항은 거부", async () => {
      const s = (await start(owner, { ids: [qs[0], qs[1]] })).data as string;
      expect((await answer(owner, s, qs[2], 1)).error?.message).toContain("시험지에 없는 문항");
      expect(await answers(s)).toEqual([]);
    });

    it("선지 ord 0·11·null 원소는 범위 거부, 4지 문항의 5·7 은 없는 선지(MA4) — 기존 답안·답안 선지는 그대로", async () => {
      const s = await started(3);
      for (const ord of [0, 11, [1, 11]]) expect((await answer(owner, s, qs[0], ord)).error?.message).toContain("1~10");
      expect((await owner.schema("learning").rpc("exam_answer", { p_sitting: s, p_question: qs[0], p_ords: [1, null] })).error?.message).toContain("1~10");
      for (const ord of [5, [2, 7]]) expect((await answer(owner, s, qs[0], ord)).error?.message).toContain("없는 선지");
      expect(await brief(s)).toEqual([{ question_id: qs[0], selected_ord: 3, confused: false, is_correct: null }]);
      expect(await choicesOf(s, qs[0])).toEqual([3]);
    });

    it("제출 뒤에는 거부", async () => {
      const s = await started(1);
      expect((await submit(owner, s)).error).toBeNull();
      expect((await answer(owner, s, qs[0], 2)).error?.message).toContain("이미 제출");
      expect((await answers(s))[0].selected_ord).toBe(1);
    });

    it("마감 + 5초 유예가 지나면 거부, 유예 안이면 저장", async () => {
      const s = await started(1);
      await backdate(s, 302);
      expect((await answer(owner, s, qs[1], 2)).error).toBeNull();
      await backdate(s, 320);
      expect((await answer(owner, s, qs[0], 3)).error?.message).toContain("시간이 끝났습니다");
      expect((await brief(s)).map((a) => a.selected_ord)).toEqual([1, 2]);
    });

    it("답안 저장과 제출이 경합해도 제출된 응시의 답안은 모두 answered_at <= submitted_at (10회)", async () => {
      for (let i = 0; i < 10; i++) {
        const s = await started(1);
        await Promise.all([answer(owner, s, qs[1], 1), submit(owner2, s)]);
        const row = await sitting(s);
        expect(row.submitted_at).not.toBeNull();
        for (const a of await answers(s)) {
          expect(Date.parse(a.answered_at as string)).toBeLessThanOrEqual(Date.parse(row.submitted_at));
          expect(a.is_correct).not.toBeNull();
        }
      }
    });
  });

  describe("exam_submit (ME2·ME5·ME6)", () => {
    it("서버가 catalog 정답으로 채점한다 — 정답 1·오답 1·안 푼 1 → correct_count 1", async () => {
      const s = await started(1);
      await answer(owner, s, qs[1], 2);
      await answer(owner, s, qs[2], null, true);
      const { data, error } = await submit(owner, s);
      expect(error).toBeNull();
      expect(data).toMatchObject({ id: s, submit_reason: "manual", correct_count: 1, total: 3 });
      expect(await brief(s)).toEqual([
        { question_id: qs[0], selected_ord: 1, confused: false, is_correct: true },
        { question_id: qs[1], selected_ord: 2, confused: false, is_correct: false },
        { question_id: qs[2], selected_ord: null, confused: true, is_correct: false },
      ]);
    });

    it("한 번만 확정 — 두 번째 호출은 첫 결과 그대로", async () => {
      const s = await started(1);
      const first = await submit(owner, s);
      const second = await submit(owner, s, "timeout");
      expect(second.error).toBeNull();
      expect(second.data).toEqual(first.data);
    });

    it("동시 제출 두 건은 같은 결과 한 행", async () => {
      const s = await started(1);
      const [a, b] = await Promise.all([submit(owner, s), submit(owner2, s, "timeout")]);
      expect([a.error, b.error]).toEqual([null, null]);
      expect(b.data).toEqual(a.data);
      expect(a.data.correct_count).toBe(1);
      expect(await sitting(s)).toEqual(a.data);
    });

    it("마감 전에 온 timeout 은 manual 로, submitted_at <= 지금", async () => {
      const s = await started();
      const { data } = await submit(owner, s, "timeout");
      expect(data.submit_reason).toBe("manual");
      expect(Date.parse(data.submitted_at)).toBeLessThanOrEqual(Date.now() + 1000);
      expect(Date.parse(data.submitted_at)).toBeLessThan(deadline(data));
    });

    it("마감이 지난 응시는 manual 로 제출해도 timeout·마감 시각으로 확정", async () => {
      const s = await started();
      await backdate(s, 320);
      const { data, error } = await submit(owner, s, "manual");
      expect(error).toBeNull();
      expect(data.submit_reason).toBe("timeout");
      expect(Date.parse(data.submitted_at)).toBe(deadline(data));
    });

    it("사유가 manual·timeout 이 아니면 거부", async () => {
      const s = await started();
      expect((await submit(owner, s, "other")).error).not.toBeNull();
      expect((await sitting(s)).submitted_at).toBeNull();
    });
  });

  describe("풀이 기록 (ME16) — 확정과 같은 트랜잭션에서 문항별 1건", () => {
    /** 다른 테스트의 기록과 섞이지 않게 문항을 새로 만들어 응시를 시작한다 */
    const fresh = async (n = 4, ref: unknown = { set_id: randomUUID() }) => {
      const ids = await seedQuestions(pub.id, n);
      const { data, error } = await start(owner, { ids, ref });
      if (error) throw error;
      return { ids, s: data as string };
    };
    const attempts = async (ids: string[]) => {
      const { data, error } = await admin()
        .from("attempts")
        .select("user_id, question_id, selected_ord, is_correct, confused, elapsed_sec, created_at")
        .in("question_id", ids);
      if (error) throw error;
      return data as unknown as Record<string, unknown>[];
    };
    const byQ = (rows: Record<string, unknown>[], q: string) => rows.filter((r) => r.question_id === q);

    it("제출하면 문항 수만큼 — 정답·오답·안 푼·헷갈림만 각 1행, 값과 시각이 맞다", async () => {
      const { ids, s } = await fresh();
      await answer(owner, s, ids[0], 1);
      await answer(owner, s, ids[1], 3, true);
      await answer(owner, s, ids[3], null, true);
      const { data, error } = await submit(owner, s);
      expect(error).toBeNull();
      const rows = await attempts(ids);
      expect(rows).toHaveLength(4);
      const at = Date.parse(data.submitted_at);
      for (const r of rows) {
        expect(r).toMatchObject({ user_id: ownerId, elapsed_sec: null });
        expect(Date.parse(r.created_at as string)).toBe(at);
      }
      const pick = ({ selected_ord, is_correct, confused }: Record<string, unknown>) => ({ selected_ord, is_correct, confused });
      expect(byQ(rows, ids[0]).map(pick)).toEqual([{ selected_ord: 1, is_correct: true, confused: false }]);
      expect(byQ(rows, ids[1]).map(pick)).toEqual([{ selected_ord: 3, is_correct: false, confused: true }]);
      expect(byQ(rows, ids[2]).map(pick)).toEqual([{ selected_ord: null, is_correct: false, confused: false }]);
      expect(byQ(rows, ids[3]).map(pick)).toEqual([{ selected_ord: null, is_correct: false, confused: true }]);
    });

    it("두 번째 제출 호출은 기록을 다시 남기지 않는다", async () => {
      const { ids, s } = await fresh(2);
      await submit(owner, s);
      expect(await attempts(ids)).toHaveLength(2);
      expect((await submit(owner, s, "timeout")).error).toBeNull();
      expect(await attempts(ids)).toHaveLength(2);
    });

    it("동시 제출 두 건이어도 문항 수만큼만", async () => {
      const { ids, s } = await fresh(3);
      await answer(owner, s, ids[0], 1);
      const [a, b] = await Promise.all([submit(owner, s), submit(owner2, s)]);
      expect([a.error, b.error]).toEqual([null, null]);
      expect(await attempts(ids)).toHaveLength(3);
    });

    it("응시 중 삭제된 문항은 건너뛰고 오류 없이 확정 (ME11)", async () => {
      const { ids, s } = await fresh(3);
      await answer(owner, s, ids[1], 1);
      await serviceDb().schema("catalog").from("questions").delete().eq("id", ids[1]);
      const { data, error } = await submit(owner, s);
      expect(error).toBeNull();
      expect(data.submitted_at).not.toBeNull();
      const rows = await attempts(ids);
      expect(rows.map((r) => r.question_id).sort()).toEqual([ids[0], ids[2]].sort());
    });

    it("exam_start 가 마감 지난 응시를 안에서 확정할 때도 기록이 남는다 (ME6)", async () => {
      const ref = { set_id: randomUUID() };
      const { ids, s } = await fresh(2, ref);
      await answer(owner, s, ids[0], 1);
      await backdate(s, 320);
      await expectRestarted(await start(owner, { ids, ref }), s);
      const old = await sitting(s);
      expect(old.submit_reason).toBe("timeout");
      const rows = await attempts(ids);
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => Date.parse(r.created_at as string) === Date.parse(old.submitted_at))).toBe(true);
      expect(byQ(rows, ids[0])[0]).toMatchObject({ selected_ord: 1, is_correct: true });
    });

    it("안 푼 문항 기록은 question_stats 에서 채점 1·오답 1 (오답률 100% 초과 방지)", async () => {
      const { ids, s } = await fresh(1);
      expect((await submit(owner, s)).error).toBeNull();
      const { data, error } = await owner.schema("learning").rpc("question_stats", { p_subject: pub.id });
      expect(error).toBeNull();
      const row = (data as Record<string, unknown>[]).find((r) => r.question_id === ids[0]);
      expect(row).toMatchObject({ attempt_count: 1, wrong_count: 1, last_correct: false });
    });
  });

  describe("복수 정답 답안·채점 (복수 정답 7/12, MA4·MA9·MA12·MA15·MA17)", () => {
    const MIGRATION = "20261225030413_multi_answer_exam_answers";
    const attemptsOf = async (ids: string[]) => {
      const { data, error } = await raw(serviceDb()).schema("learning").from("attempts").select("question_id, selected_ord, is_correct, attempt_choices(ord)").in("question_id", ids);
      if (error) throw error;
      const rows = data as { question_id: string; selected_ord: number | null; is_correct: boolean; attempt_choices: { ord: number }[] }[];
      return ids.map((id) => rows.filter((r) => r.question_id === id).map((r) => [r.selected_ord, r.is_correct, r.attempt_choices.map((c) => c.ord).sort()]));
    };

    it("답안 선지 전체 교체: 옛 열은 MA9 값, 응시 중 정오는 비어 있고(MA17) 본인 끼워 읽기는 목록", async () => {
      const [mq] = await seedQuestions(pub.id, 1, [[1, 3]]);
      const s = (await start(owner, { ids: [mq] })).data as string;
      expect((await answer(owner, s, mq, [3, 1, 3], true)).error).toBeNull();
      expect(await choicesOf(s, mq)).toEqual([1, 3]);
      expect(await brief(s)).toEqual([{ question_id: mq, selected_ord: null, confused: true, is_correct: null }]);
      expect((await examRepo(ownerTyped).answers(s)).map((a) => [a.selectedOrds, a.isCorrect])).toEqual([[[1, 3], null]]);
      expect((await answer(owner, s, mq, [2])).error).toBeNull();
      expect([await choicesOf(s, mq), (await brief(s))[0].selected_ord]).toEqual([[2], 2]);
      expect((await answer(owner, s, mq, [])).error).toBeNull();
      expect([await choicesOf(s, mq), (await brief(s))[0]]).toEqual([[], { question_id: mq, selected_ord: null, confused: true, is_correct: null }]);
      // 다른 사용자는 답안 선지를 읽지도, 그 응시에 쓰지도 못한다
      expect((await other.schema("learning").from("exam_answer_choices").select("ord").eq("sitting_id", s)).data).toEqual([]);
      expect((await answer(other, s, mq, [1, 3])).error?.message).toContain("응시를 찾을 수 없습니다");
      expect(await choicesOf(s, mq)).toEqual([]);
    });

    it("복수 정답이 섞인 시험지: 집합이 같을 때만 정답, 일부·초과·안 푼·헷갈림만은 오답, 풀이·고른 선지 복사", async () => {
      // 0 단일 정답 맞음 · 1 복수 정확(순서 무관) · 2 복수 일부만 · 3 복수 초과 · 4 답안 없음 · 5 헷갈림만 · 6 정답 미지정 문항을 고름
      const ids = await seedQuestions(pub.id, 7, [[2], [1, 3], [1, 3], [1, 3], [1, 3], [2, 4], []]);
      const s = (await start(owner, { ids })).data as string;
      for (const [i, ords, confused] of [[0, [2]], [1, [3, 1]], [2, [1]], [3, [1, 2, 3]], [5, [], true], [6, [1]]] as const) {
        expect((await answer(owner, s, ids[i], [...ords], confused)).error).toBeNull();
      }
      const { data, error } = await submit(owner, s);
      expect(error).toBeNull();
      expect(data).toMatchObject({ correct_count: 2, total: 7 });
      expect((await brief(s)).map((a) => [ids.indexOf(a.question_id as string), a.is_correct]).sort()).toEqual([[0, true], [1, true], [2, false], [3, false], [5, false], [6, false]]);
      expect(await attemptsOf(ids)).toEqual([
        [[2, true, [2]]],
        [[null, true, [1, 3]]],
        [[1, false, [1]]],
        [[null, false, [1, 2, 3]]],
        [[null, false, []]],
        [[null, false, []]],
        [[1, false, [1]]],
      ]);
      // 결과 읽기(소유자): 답안 선지 끼워 읽기와 확정 정오
      expect((await examRepo(ownerTyped).answers(s)).find((a) => a.questionId === ids[3])).toMatchObject({ selectedOrds: [1, 2, 3], isCorrect: false });
    });

    it("권한: anon·타인은 새 함수를 쓸 수 없고, 확정 함수는 사용자에게 열려 있지 않다", async () => {
      const anon = (await import("@supabase/supabase-js")).createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
      const s = await started(1);
      expect((await anon.schema("learning").rpc("exam_answer", { p_sitting: s, p_question: qs[0], p_ords: [2] })).error).not.toBeNull();
      expect((await owner.schema("learning").rpc("exam_finalize", { p_sitting: s })).error).not.toBeNull();
      expect((await sitting(s)).submitted_at).toBeNull();
      const priv = (role: string, fn: string) => `has_function_privilege('${role}', '${fn}', 'execute')`;
      const fn = "learning.exam_answer(uuid,uuid,int[],boolean)";
      const old = "learning.exam_answer(uuid,uuid,int,boolean)";
      expect(sql(`select ${priv("anon", fn)} || ':' || ${priv("authenticated", fn)} || ':' || ${priv("authenticated", "learning.exam_finalize(uuid)")} || ':' || ${priv("anon", old)};`).rows).toEqual(["false:true:false:false"]);
    });

    it("옛 서명 exam_answer(p_ord) 는 새 함수로 넘어가 같은 검사(1~10·없는 선지)를 거친다", async () => {
      const s = await started();
      const old = (ord: number | null) => owner.schema("learning").rpc("exam_answer", { p_sitting: s, p_question: qs[0], p_ord: ord });
      expect((await old(2)).error).toBeNull();
      expect((await old(7)).error?.message).toContain("없는 선지");
      expect((await old(11)).error?.message).toContain("1~10");
      expect([await choicesOf(s, qs[0]), (await brief(s))[0].selected_ord]).toEqual([[2], 2]);
      expect((await old(null)).error).toBeNull();
      expect(await choicesOf(s, qs[0])).toEqual([]);
    });

    it("응시 중 선지가 줄거나 문항이 지워져도: 저장된 번호는 다시 검사하지 않아 헷갈림 토글·다른 답 저장·수동 제출이 된다(그 답안은 오답)", async () => {
      const ids = await seedQuestions(pub.id, 3, [[1], [1], [1]]);
      const s = (await start(owner, { ids })).data as string;
      expect((await answer(owner, s, ids[0], [4])).error).toBeNull();
      expect((await answer(owner, s, ids[1], [1])).error).toBeNull();
      const cat = serviceDb().schema("catalog");
      expect((await cat.from("choices").delete().eq("question_id", ids[0]).eq("ord", 4)).error).toBeNull(); // 재반입으로 4지 → 3지
      expect((await cat.from("questions").delete().eq("id", ids[1])).error).toBeNull(); // 응시 중 삭제
      expect((await answer(owner, s, ids[0], [4], true)).error).toBeNull(); // 헷갈림만 바꿈(화면은 현재 선택 전체를 다시 보낸다)
      expect((await answer(owner, s, ids[1], [1], true)).error).toBeNull();
      expect((await answer(owner, s, ids[0], [4, 2])).error).toBeNull(); // 새로 고른 2 는 실제 선지
      expect((await answer(owner, s, ids[0], [3])).error).toBeNull();
      expect((await answer(owner, s, ids[0], [4])).error?.message).toContain("없는 선지"); // 한 번 놓은 4 는 이제 새 선택이라 검사
      expect((await answer(owner, s, ids[0], [4, 2])).error?.message).toContain("없는 선지");
      expect((await answer(owner, s, ids[0], [3], true)).error).toBeNull();
      expect((await answer(owner, s, ids[2], [1, 4])).error).toBeNull();
      const { data, error } = await submit(owner, s);
      expect(error).toBeNull();
      expect(data).toMatchObject({ correct_count: 0, total: 3 });
      // 지금은 없는 선지가 섞인 답안은 오답으로 채점된다(막지 않는다)
      const s2 = (await start(owner, { ids: [ids[0], ids[2]] })).data as string;
      expect((await answer(owner, s2, ids[0], [1])).error).toBeNull();
      expect((await serviceDb().schema("catalog").from("choices").delete().eq("question_id", ids[0]).eq("ord", 1)).error).toBeNull();
      expect((await answer(owner, s2, ids[0], [1], true)).error).toBeNull();
      expect((await submit(owner, s2)).data).toMatchObject({ correct_count: 0, total: 2 });
      expect((await brief(s2)).map((a) => a.is_correct)).toEqual([false]);
    });

    it("롤백 왕복: 내리면 새 함수가 없고 열 검사(1~10)는 그대로라 6번을 고른 미제출 응시도 확정된다, 다시 올려도 같다", async () => {
      const [q6] = await seedQuestions(pub.id, 1, [[6]]);
      expect((await serviceDb().schema("catalog").from("choices").insert([5, 6].map((ord) => ({ question_id: q6, ord, text: `선지 ${ord}`, is_correct: ord === 6 })))).error).toBeNull();
      const s = (await start(owner, { ids: [q6] })).data as string;
      expect((await answer(owner, s, q6, [6])).error).toBeNull();
      const strip = (t: string) => t.replace(/^\s*(begin|commit);\s*$/gim, "");
      const down = strip(readFileSync(`supabase/rollback/${MIGRATION}_down.sql`, "utf8"));
      const up = readFileSync(`supabase/migrations/${MIGRATION}.sql`, "utf8");
      const probe = `select (to_regprocedure('learning.exam_answer(uuid,uuid,int[],boolean)') is not null) || ':' || (select pg_get_constraintdef(oid) like '%<= 10%' from pg_constraint where conname = 'exam_answers_selected_ord_check');`;
      const fin = `select (learning.exam_finalize('${s}')).correct_count;`;
      const out = sql(`begin;\n${probe}\n${down}\n${probe}\n${fin}\n${up}\n${probe}\nrollback;`);
      expect(out.message).toBeNull();
      expect(out.rows).toEqual(["true:true", "false:true", "1", "true:true"]);
    });
  });

  it("답안이 1000행을 넘어도 examRepo.answers 는 전부 돌려준다 (max_rows 잘림 방지)", async () => {
    const { data: id, error } = await start(owner, { ref: { set_id: randomUUID() } });
    if (error) throw error;
    const rows = Array.from({ length: 1001 }, () => ({ sitting_id: id as string, question_id: randomUUID(), selected_ord: 1 }));
    const ins = await admin().from("exam_answers").insert(rows);
    if (ins.error) throw ins.error;
    const got = await examRepo(ownerTyped).answers(id as string);
    expect(got).toHaveLength(1001);
    const ids = got.map((a) => a.questionId);
    expect(ids).toEqual([...ids].sort());
  });
});
