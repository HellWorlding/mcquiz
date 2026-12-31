import { createClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/db/database.types";
import { serviceDb, tempSubject, userDb } from "../helpers";

const stamp = `${Date.now()}`;
const admin = serviceDb();
const created: string[] = [];

afterAll(async () => {
  if (created.length) await admin.schema("catalog").from("subjects").delete().in("id", created);
});

const anonDb = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

const item = (n: number, over: Record<string, unknown> = {}) => ({
  prompt: `질문 ${n} ${stamp}`,
  choices: [1, 2, 3, 4].map((k) => ({ text: `선지 ${k}`, explanation: k === 2 ? "정답 해설" : null })),
  correct: 2,
  explanation: "해설",
  hint: "힌트",
  difficulty: 2,
  tags: ["a", "b"],
  format: "markdown",
  parent_question_id: null,
  evidence_chunk_ids: [],
  ...over,
});

async function setup(tag: string) {
  const base = await tempSubject("public");
  const a = await userDb(`pq-a-${tag}-${stamp}@test.local`);
  const b = await userDb(`pq-b-${tag}-${stamp}@test.local`);
  const mk = async (u: typeof a) => {
    const r = await u.db.schema("catalog").rpc("ensure_personal_subject", { p_base: base.id });
    created.push(r.data as string);
    return r.data as string;
  };
  return { base, a, b, aSub: await mk(a), bSub: await mk(b) };
}
const add = (u: { db: ReturnType<typeof anonDb> }, sub: string, items: unknown[], path: string[] = ["1강 - 기초"], title = "세트") =>
  u.db.schema("catalog").rpc("add_personal_questions", { p_subject: sub, p_set_title: title, p_unit_path: path, p_items: items as never });

describe("개인 문항 쓰기 (add_personal_questions, UG7·UG31~34)", () => {
  it("(a) 소유자가 넣으면 세트·단원·문항·선지가 생기고 반환 모양이 맞다", async () => {
    const { base, a, aSub } = await setup("a");
    try {
      const r = await add(a, aSub, [item(1), item(2)], ["1강 - 기초", "2) 세부"]);
      expect(r.error).toBeNull();
      const d = r.data as { set_id: string; inserted: string[]; skipped: unknown[] };
      expect(d.inserted).toHaveLength(2);
      expect(d.skipped).toEqual([]);
      const set = await a.db.schema("catalog").from("question_sets").select("subject_id, title, source_filename, created_by").eq("id", d.set_id).single();
      expect(set.data).toEqual({ subject_id: aSub, title: "세트", source_filename: null, created_by: a.id });
      const units = await a.db.schema("catalog").from("units").select("id, parent_id, no, title").eq("subject_id", aSub).order("sort");
      expect(units.data?.map((u) => [u.no, u.title])).toEqual([[1, "1강 - 기초"], [2, "2) 세부"]]);
      expect(units.data?.[1].parent_id).toBe(units.data?.[0].id);
      const qs = await a.db.schema("catalog").from("questions").select("*, choices(ord, text, explanation)").eq("subject_id", aSub).order("ord");
      expect(qs.data).toHaveLength(2);
      expect(qs.data?.[0]).toMatchObject({ set_id: d.set_id, unit_id: units.data?.[1].id, ord: 1, choice_count: 4, correct_choice: 2, hint: "힌트", tags: ["a", "b"], difficulty: "medium", format: "markdown", needs_review: false, parent_question_id: null });
      expect(qs.data?.[0].choices.map((c: { ord: number }) => c.ord).sort()).toEqual([1, 2, 3, 4]);
    } finally {
      await base.cleanup();
    }
  });

  it("(b) 같은 질문문을 다시 넣으면 duplicate_prompt 로 건너뛴다 (멱등)", async () => {
    const { base, a, aSub } = await setup("b");
    try {
      await add(a, aSub, [item(1)]);
      const r = await add(a, aSub, [item(1, { prompt: `  ${"질문 1 " + stamp}`.toUpperCase().replace("  ", " ") }), item(3), item(3)]);
      const d = r.data as { inserted: string[]; skipped: { index: number; reason: string }[] };
      expect(d.inserted).toHaveLength(1);
      expect(d.skipped).toEqual([{ index: 0, reason: "duplicate_prompt" }, { index: 2, reason: "duplicate_prompt" }]);
      const { count } = await a.db.schema("catalog").from("questions").select("id", { count: "exact", head: true }).eq("subject_id", aSub);
      expect(count).toBe(2);
      const sets = await a.db.schema("catalog").from("question_sets").select("id").eq("subject_id", aSub);
      expect(sets.data).toHaveLength(1);
    } finally {
      await base.cleanup();
    }
  });

  it("(c) 타인의 개인 과목·공개 과목에는 not_owner", async () => {
    const { base, a, aSub, bSub } = await setup("c");
    try {
      for (const sub of [bSub, base.id]) {
        const r = await add(a, sub, [item(1)]);
        expect(r.error?.message).toBe("not_owner");
        expect(r.error?.code).toBe("42501");
      }
    } finally {
      await base.cleanup();
    }
    expect(aSub).toBeTruthy();
  });

  it("(d) 0개·31개는 too_many_items", async () => {
    const { base, a, aSub } = await setup("d");
    try {
      const r = await add(a, aSub, Array.from({ length: 31 }, (_, i) => item(i)));
      expect(r.error?.message).toBe("too_many_items");
      expect(r.error?.code).toBe("22023");
      expect((await add(a, aSub, [])).error?.message).toBe("too_many_items");
      const ok = await add(a, aSub, Array.from({ length: 30 }, (_, i) => item(i)));
      expect((ok.data as { inserted: string[] }).inserted).toHaveLength(30);
    } finally {
      await base.cleanup();
    }
  });

  it("(e) 선지 1개 항목은 invalid, 나머지는 들어간다 (선지 2~10개)", async () => {
    const { base, a, aSub } = await setup("e");
    try {
      const bad = item(1, { choices: [{ text: "a" }] });
      const r = await add(a, aSub, [bad, item(2), item(3, { correct: 9 }), item(4, { parent_question_id: "not-a-uuid" })]);
      const d = r.data as { inserted: string[]; skipped: { index: number; reason: string }[] };
      expect(d.inserted).toHaveLength(1);
      expect(d.skipped).toEqual([{ index: 0, reason: "invalid", field: "choices" }, { index: 2, reason: "invalid", field: "correct" }, { index: 3, reason: "invalid", field: "parent_question_id" }]);
    } finally {
      await base.cleanup();
    }
  });

  it("복수 정답: correct_choices 를 선지 is_correct 로, 옛 열은 정답 1개일 때만 그 번호 (선지 2~10개)", async () => {
    const { base, a, aSub } = await setup("m");
    const cs = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `선지 ${i + 1}`, explanation: `해설 ${i + 1}` }));
    try {
      const r = await add(a, aSub, [
        item(1, { choices: cs(6), correct: undefined, correct_choices: [5, 1, 3] }),
        item(2, { correct: undefined, correct_choices: [2] }),
        item(3, { choices: cs(10), correct: 10 }),
        item(4, { choices: cs(2), correct: 1 }),
      ]);
      expect(r.error).toBeNull();
      const d = r.data as { inserted: string[]; skipped: unknown[] };
      expect(d.skipped).toEqual([]);
      const qs = await a.db.schema("catalog").from("questions").select("ord, choice_count, correct_choice, needs_review, choices(ord, is_correct, explanation)").eq("subject_id", aSub).order("ord");
      const shape = qs.data!.map((q) => {
        const sorted = [...q.choices].sort((x, y) => x.ord - y.ord);
        return [q.choice_count, q.correct_choice, q.needs_review, sorted.filter((c) => c.is_correct).map((c) => c.ord), sorted.every((c) => c.explanation === `해설 ${c.ord}` || c.explanation === (c.ord === 2 ? "정답 해설" : null))];
      });
      expect(shape).toEqual([
        [6, null, false, [1, 3, 5], true],
        [4, 2, false, [2], true],
        [10, 10, false, [10], true],
        [2, 1, false, [1], true],
      ]);
    } finally {
      await base.cleanup();
    }
  });

  it("복수 정답 검사: 두 필드 함께·빈 목록·겹침·범위 밖·전부 정답·번호 아닌 값·선지 11개는 그 항목만 invalid", async () => {
    const { base, a, aSub } = await setup("mv");
    try {
      const r = await add(a, aSub, [
        item(1, { correct: 2, correct_choices: [1, 2] }),
        item(2, { correct: undefined, correct_choices: [] }),
        item(3, { correct: undefined, correct_choices: [2, 2] }),
        item(4, { correct: undefined, correct_choices: [1, 5] }),
        item(5, { correct: undefined, correct_choices: [1, 2, 3, 4] }),
        item(6, { correct: undefined, correct_choices: ["1"] }),
        item(7, { correct: undefined, correct_choices: 2 }),
        item(8, { choices: Array.from({ length: 11 }, (_, i) => ({ text: `선지 ${i + 1}` })) }),
        item(9, { correct: undefined }),
        item(10, { correct: undefined, correct_choices: [1, 4] }),
      ]);
      expect(r.error).toBeNull();
      const d = r.data as { inserted: string[]; skipped: { index: number; reason: string; field?: string }[] };
      expect(d.inserted).toHaveLength(1);
      expect(d.skipped.map((x) => [x.index, x.field])).toEqual([
        [0, "correct"], [1, "correct"], [2, "correct"], [3, "correct"], [4, "correct"], [5, "correct"], [6, "correct"], [7, "choices"], [8, "correct"],
      ]);
    } finally {
      await base.cleanup();
    }
  });

  it("부모 문항: 읽을 수 있는 문항만 가리킬 수 있다", async () => {
    const { base, a, aSub, bSub } = await setup("p");
    const b = await userDb(`pq-b-p-${stamp}@test.local`);
    try {
      const mine = (await add(a, aSub, [item(1)])).data as { inserted: string[] };
      const theirs = (await add(b, bSub, [item(1)])).data as { inserted: string[] };
      const r = await add(a, aSub, [item(2, { parent_question_id: mine.inserted[0] }), item(3, { parent_question_id: theirs.inserted[0] })]);
      const d = r.data as { inserted: string[]; skipped: { index: number; reason: string }[] };
      expect(d.inserted).toHaveLength(1);
      expect(d.skipped).toEqual([{ index: 1, reason: "invalid", field: "parent_question_id" }]);
      const q = await a.db.schema("catalog").from("questions").select("parent_question_id").eq("id", d.inserted[0]).single();
      expect(q.data?.parent_question_id).toBe(mine.inserted[0]);
    } finally {
      await base.cleanup();
    }
  });

  it("입력 검증: 긴 문자열·난이도 7·tags 문자열·prompt 숫자는 그 항목만 invalid, 호출은 성공", async () => {
    const { base, a, aSub } = await setup("v");
    try {
      const r = await add(a, aSub, [
        item(1, { prompt: "가".repeat(2001) }),
        item(2, { difficulty: 7 }),
        item(3, { tags: "abc" }),
        item(4, { prompt: 123 }),
        item(5, { correct: "2" }),
        item(6, { hint: "h".repeat(501) }),
        item(7, { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }),
        item(8, { choices: [1, 2, 3, 4].map((k) => ({ text: k === 3 ? "x".repeat(501) : `선지 ${k}` })) }),
        item(9, { format: "html" }),
        item(10),
      ]);
      expect(r.error).toBeNull();
      const d = r.data as { inserted: string[]; skipped: { index: number; reason: string; field?: string }[] };
      expect(d.inserted).toHaveLength(1);
      expect(d.skipped.map((x) => [x.index, x.reason, x.field])).toEqual([
        [0, "invalid", "prompt"], [1, "invalid", "difficulty"], [2, "invalid", "tags"], [3, "invalid", "prompt"], [4, "invalid", "correct"],
        [5, "invalid", "hint"], [6, "invalid", "tags"], [7, "invalid", "choices.text"], [8, "invalid", "format"],
      ]);
      const big = await add(a, aSub, [item(11, { explanation: "z".repeat(600_000) })]);
      expect(big.error?.message).toBe("too_large");
      expect((await add(a, aSub, [item(12)], ["x".repeat(201)])).error?.code).toBe("22023");
      expect((await add(a, aSub, [item(12)], ["a"], "t".repeat(201))).error?.code).toBe("22023");
    } finally {
      await base.cleanup();
    }
  });

  it("단원 번호가 이미 쓰인 경우: 번호 없이 만들고 호출은 성공", async () => {
    const { base, a, aSub } = await setup("u");
    try {
      expect((await add(a, aSub, [item(1)], ["1강 A"])).error).toBeNull();
      const r = await add(a, aSub, [item(2)], ["1강 B"]);
      expect(r.error).toBeNull();
      expect((r.data as { inserted: string[] }).inserted).toHaveLength(1);
      const units = await a.db.schema("catalog").from("units").select("title, no").eq("subject_id", aSub).order("sort");
      expect(units.data).toEqual([{ title: "1강 A", no: 1 }, { title: "1강 B", no: null }]);
    } finally {
      await base.cleanup();
    }
  });

  it("(f) 소유자만 읽는다: 관리자·타인·anon 은 0행 (세트·단원·문항·선지)", async () => {
    const { base, a, b, aSub } = await setup("f");
    const adm = await userDb(`pq-adm-${stamp}@test.local`, undefined, { admin: true });
    try {
      const d = (await add(a, aSub, [item(1)])).data as { set_id: string; inserted: string[] };
      for (const who of [b.db, adm.db, anonDb()]) {
        for (const t of ["question_sets", "units", "questions"] as const) {
          const { data } = await who.schema("catalog").from(t).select("id").eq("subject_id", aSub);
          expect(data ?? []).toEqual([]);
        }
        const { data } = await who.schema("catalog").from("choices").select("id").eq("question_id", d.inserted[0]);
        expect(data ?? []).toEqual([]);
      }
      const mine = await a.db.schema("catalog").from("choices").select("id").eq("question_id", d.inserted[0]);
      expect(mine.data).toHaveLength(4);
    } finally {
      await base.cleanup();
    }
  });

  it("(h) anon 은 호출할 수 없다", async () => {
    const r1 = await anonDb().schema("catalog").rpc("add_personal_questions", { p_subject: crypto.randomUUID(), p_set_title: "x", p_unit_path: [], p_items: [item(1)] as never });
    expect(r1.error?.code).toBe("42501");
    const r2 = await anonDb().schema("catalog").rpc("delete_unrecorded_questions", { p_question_ids: [crypto.randomUUID()] });
    expect(r2.error?.code).toBe("42501");
  });
});

describe("기록 없는 문항 삭제 (delete_unrecorded_questions, UG32)", () => {
  it("(g) 기록 없는 것만 지우고, 기록·표시·메모·모의 답안이 있는 문항과 타인 문항은 남는다", async () => {
    const { base, a, b, aSub, bSub } = await setup("g");
    try {
      const mine = (await add(a, aSub, [1, 2, 3, 4, 5].map((n) => item(n)))).data as { inserted: string[] };
      const [free, withAttempt, withMark, withNote, withExam] = mine.inserted;
      const theirs = (await add(b, bSub, [item(1)])).data as { inserted: string[] };

      expect((await admin.schema("learning").from("attempts").insert({ user_id: a.id, question_id: withAttempt, selected_ord: 1, is_correct: false })).error).toBeNull();
      expect((await admin.schema("learning").from("marks").insert({ user_id: a.id, question_id: withMark, kind: "saved" })).error).toBeNull();
      expect((await admin.schema("learning").from("notes").insert({ user_id: a.id, question_id: withNote, content: "메모" })).error).toBeNull();
      const sit = await admin.schema("learning").from("exam_sittings").insert({ user_id: a.id, subject_id: aSub, title: "t", paper_kind: "fixed", question_ids: [withExam], duration_sec: 300, total: 1 }).select("id").single();
      expect(sit.error).toBeNull();
      expect((await admin.schema("learning").from("exam_answers").insert({ sitting_id: sit.data!.id, question_id: withExam, selected_ord: 1 })).error).toBeNull();

      const del = await a.db.schema("catalog").rpc("delete_unrecorded_questions", { p_question_ids: [...mine.inserted, ...theirs.inserted] });
      expect(del.error).toBeNull();
      expect(del.data).toBe(1);
      const left = await admin.schema("catalog").from("questions").select("id").in("id", [...mine.inserted, ...theirs.inserted]);
      expect(new Set(left.data?.map((q) => q.id))).toEqual(new Set([withAttempt, withMark, withNote, withExam, ...theirs.inserted]));
      expect(left.data?.some((q) => q.id === free)).toBe(false);
      expect((await a.db.schema("catalog").rpc("delete_unrecorded_questions", { p_question_ids: [] })).data).toBe(0);
    } finally {
      await base.cleanup();
    }
  });

  it("(g2) 본인 시험지·답한 퀴즈 세션에 든 문항은 지우지 않고, 답 0개 세션(열기만 함)에만 든 문항은 지운다", async () => {
    const { base, a, aSub } = await setup("g2");
    try {
      const mine = (await add(a, aSub, [1, 2, 3, 4].map((n) => item(n)))).data as { inserted: string[] };
      const [free, inSitting, inSession, inEmptySession] = mine.inserted;
      const sit = await admin.schema("learning").from("exam_sittings").insert({ user_id: a.id, subject_id: aSub, title: "t", paper_kind: "fixed", question_ids: [inSitting], duration_sec: 300, total: 1 });
      expect(sit.error).toBeNull();
      // 답한 세션: 담은 문항 중 하나(inSession)에 답했다 → 그 세션의 문항은 사용함
      const ses = await admin.schema("learning").from("quiz_sessions").insert({ user_id: a.id, subject_id: aSub, question_ids: [inSession], answers: { [inSession]: { selectedOrds: [2] } } });
      expect(ses.error).toBeNull();
      // 답 0개 세션: 빈 답·시간만 저장된 답 → 사용으로 보지 않는다 (주소 4/4: 화면을 열면 세션이 생긴다)
      const empty = await admin.schema("learning").from("quiz_sessions").insert([
        // 여러 행을 한 번에 넣을 때 빠진 칸은 기본값이 아니라 null 이 된다(PostgREST) → 모든 행에 answers 를 적는다
        { user_id: a.id, subject_id: aSub, question_ids: [inEmptySession], answers: {} },
        { user_id: a.id, subject_id: aSub, question_ids: [inEmptySession], answers: { [inEmptySession]: { selectedOrds: [], isCorrect: null, confused: false, elapsedSec: 30 } } },
      ]);
      expect(empty.error).toBeNull();
      const del = await a.db.schema("catalog").rpc("delete_unrecorded_questions", { p_question_ids: mine.inserted });
      expect(del.data).toBe(2);
      const left = await admin.schema("catalog").from("questions").select("id").in("id", mine.inserted);
      expect(new Set(left.data?.map((q) => q.id))).toEqual(new Set([inSitting, inSession]));
      expect(left.data?.some((q) => q.id === free || q.id === inEmptySession)).toBe(false);
    } finally {
      await base.cleanup();
    }
  });
});
