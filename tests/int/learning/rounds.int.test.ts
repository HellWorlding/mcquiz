import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 회독 함수 (D-033 ①): 채점된 풀이(selected_ord 가 있거나 is_correct 가 정해진 것)를 전부 센다.
 * 모의고사에서 안 푼 문항은 회독 분모에 들고(틀림), 일반 퀴즈 기록만 있으면 값은 이전과 같다.
 * 과목·문항을 테스트마다 새로 만들어 다른 기록과 섞이지 않게 한다.
 */
type Raw = SupabaseClient;
const raw = (c: unknown) => c as Raw;

async function seedQuestions(subjectId: string, n: number) {
  const cat = serviceDb().schema("catalog");
  const set = await cat.from("question_sets").insert({ subject_id: subjectId, title: "회독" }).select("id").single();
  if (set.error) throw set.error;
  const rows = Array.from({ length: n }, (_, i) => ({ set_id: set.data.id, subject_id: subjectId, ord: i, prompt: `문항 ${i + 1}`, correct_choice: 1 }));
  const q = await cat.from("questions").insert(rows).select("id, ord").order("ord");
  if (q.error) throw q.error;
  // 모의고사 답안은 그 문항의 선지만 고를 수 있다(MA4) — 선지 4개(정답 1)
  const ch = await cat.from("choices").insert(q.data.flatMap((r) => [1, 2, 3, 4].map((ord) => ({ question_id: r.id, ord, text: `선지 ${ord}`, is_correct: ord === 1 }))));
  if (ch.error) throw ch.error;
  return q.data.map((r) => r.id);
}

describe("learning 회독 — 모의고사 안 푼 문항 포함", () => {
  let user: Raw;
  let userId: string;
  let cleanups: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    const u = await userDb("rounds-owner@test.local");
    user = raw(u.db);
    userId = u.id;
  });
  afterEach(async () => {
    for (const c of cleanups) await c();
    cleanups = [];
  });

  const fresh = async (n: number) => {
    const s = await tempSubject("public");
    cleanups.push(s.cleanup);
    return { subject: s.id, ids: await seedQuestions(s.id, n) };
  };
  const rpc = async (fn: "unit_round_scores" | "unit_attempt_counts", subject: string) => {
    const { data, error } = await user.schema("learning").rpc(fn, { p_subject: subject });
    if (error) throw error;
    return data as Record<string, unknown>[];
  };

  it("모의고사 4문항 중 2 답(1 맞음)·2 안 푼 채 제출 → 1회독 1/4, 1번 푼 문항 4", async () => {
    const { subject, ids } = await fresh(4);
    const l = user.schema("learning");
    const st = await l.rpc("exam_start", { p_subject: subject, p_title: "모의고사", p_paper_kind: "fixed", p_paper_ref: { set_id: randomUUID() }, p_question_ids: ids, p_duration_sec: 300 });
    if (st.error) throw st.error;
    const sitting = st.data as string;
    expect((await l.rpc("exam_answer", { p_sitting: sitting, p_question: ids[0], p_ord: 1 })).error).toBeNull();
    expect((await l.rpc("exam_answer", { p_sitting: sitting, p_question: ids[1], p_ord: 2 })).error).toBeNull();
    expect((await l.rpc("exam_submit", { p_sitting: sitting, p_reason: "manual" })).error).toBeNull();

    expect(await rpc("unit_round_scores", subject)).toEqual([{ unit_id: null, round_no: 1, n: 4, n_correct: 1 }]);
    expect(await rpc("unit_attempt_counts", subject)).toEqual([{ unit_id: null, attempts: 1, n: 4, n_correct: 1 }]);
  });

  it("일반 퀴즈 기록만 있으면 이전과 같다 — 헷갈림만 표시(둘 다 null)는 빠진다", async () => {
    const { subject, ids } = await fresh(4);
    const t = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
    const rows = [
      { question_id: ids[0], selected_ord: 1, is_correct: true, created_at: t(1) },
      { question_id: ids[0], selected_ord: 2, is_correct: false, created_at: t(2) },
      { question_id: ids[1], selected_ord: 2, is_correct: false, created_at: t(1) },
      { question_id: ids[2], selected_ord: null, is_correct: null, confused: true, created_at: t(1) },
    ].map((r) => ({ user_id: userId, confused: false, ...r }));
    const ins = await user.schema("learning").from("attempts").insert(rows);
    expect(ins.error).toBeNull();

    const byRound = (r: Record<string, unknown>) => r.round_no as number;
    expect((await rpc("unit_round_scores", subject)).sort((a, b) => byRound(a) - byRound(b))).toEqual([
      { unit_id: null, round_no: 1, n: 2, n_correct: 1 },
      { unit_id: null, round_no: 2, n: 1, n_correct: 0 },
    ]);
    const byAttempts = (r: Record<string, unknown>) => r.attempts as number;
    expect((await rpc("unit_attempt_counts", subject)).sort((a, b) => byAttempts(a) - byAttempts(b))).toEqual([
      { unit_id: null, attempts: 0, n: 2, n_correct: 0 },
      { unit_id: null, attempts: 1, n: 1, n_correct: 0 },
      { unit_id: null, attempts: 2, n: 1, n_correct: 0 },
    ]);
  });
});
