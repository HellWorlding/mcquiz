import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/db/database.types";
import { subjectRepo } from "@/contexts/catalog/infrastructure/supabase/subject.repo";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * catalog.question_counts_by_subject (MCP list_subjects 를 과목마다 RPC 하던 것을 한 번으로, 2026-12-26 성능 점검).
 * 공개 과목(단원 문항 2 + 단원 없는 문항 1 + 개념 확인 문항 1)과 제한 과목(문항 1), 문항 없는 공개 과목을 두고
 * ① 과목별 수 = question_counts_by_unit 합계 ② RLS 로 보이는 과목만 ③ anon 은 실행 못 함 을 본다. 이름은 전부 지어낸 것이다.
 */
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const admin = serviceDb();
const cat = () => admin.schema("catalog");
const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

type Client = Awaited<ReturnType<typeof userDb>>["db"];
const countsOf = async (db: Client) => {
  const { data, error } = await db.schema("catalog").rpc("question_counts_by_subject");
  if (error) throw error;
  return new Map(data!.map((r) => [r.subject_id, Number(r.n)]));
};
const unitSum = async (db: Client, subjectId: string) => {
  const { data, error } = await db.schema("catalog").rpc("question_counts_by_unit", { p_subject: subjectId });
  if (error) throw error;
  return data!.reduce((a, r) => a + Number(r.n), 0);
};

describe("catalog.question_counts_by_subject", () => {
  const cleanups: (() => Promise<void>)[] = [];
  let pub: string, hidden: string, empty: string;
  let member: Client, outsider: Client;

  beforeAll(async () => {
    const p = await tempSubject("public"); cleanups.push(p.cleanup); pub = p.id;
    const h = await tempSubject("restricted"); cleanups.push(h.cleanup); hidden = h.id;
    const e = await tempSubject("public"); cleanups.push(e.cleanup); empty = e.id;

    const u = await cat().from("units").insert({ subject_id: pub, title: `가상 단원 ${tag}` }).select("id").single();
    if (u.error) throw u.error;
    const ls = await admin.schema("curriculum").from("lessons").insert({ subject_id: pub, unit_id: u.data.id, title: `가상 레슨 ${tag}`, body_md: "본문", status: "published" }).select("id").single();
    if (ls.error) throw ls.error;
    const st = await cat().from("question_sets").insert([{ subject_id: pub, title: `가상 세트 ${tag}` }, { subject_id: hidden, title: `가상 제한 세트 ${tag}` }]).select("id, subject_id");
    if (st.error) throw st.error;
    const setOf = (s: string) => st.data.find((r) => r.subject_id === s)!.id;
    // 여러 행을 한 번에 넣으면 PostgREST 가 빠진 열을 null 로 보낸다(기본값 미적용) → kind 를 모든 행에 적는다
    const { error } = await cat().from("questions").insert([
      { subject_id: pub, kind: "normal", set_id: setOf(pub), unit_id: u.data.id, ord: 1, prompt: `가상 문항 1 ${tag}`, correct_choice: 1 },
      { subject_id: pub, kind: "normal", set_id: setOf(pub), unit_id: u.data.id, ord: 2, prompt: `가상 문항 2 ${tag}`, correct_choice: 1 },
      { subject_id: pub, kind: "normal", set_id: setOf(pub), unit_id: null, ord: 3, prompt: `가상 문항 3 ${tag}`, correct_choice: 1 },
      { subject_id: pub, kind: "check", lesson_id: ls.data.id, unit_id: u.data.id, ord: 1, prompt: `가상 확인 ${tag}`, correct_choice: 1 },
      { subject_id: hidden, kind: "normal", set_id: setOf(hidden), ord: 1, prompt: `가상 제한 문항 ${tag}`, correct_choice: 1 },
    ]);
    if (error) throw error;

    const m = await userDb(`counts-member-${tag}@example.com`);
    member = m.db;
    const g = await admin.schema("access").from("subject_members").insert({ subject_id: hidden, user_id: m.id });
    if (g.error) throw g.error;
    outsider = (await userDb(`counts-outsider-${tag}@example.com`)).db;
  });
  afterAll(async () => { for (const c of cleanups) await c(); });

  it("보통 문항만 과목별로 센다 — 단원 없는 문항 포함, 개념 확인 문항 제외, 문항 없는 과목은 행 없음", async () => {
    const counts = await countsOf(member);
    expect(counts.get(pub)).toBe(3);
    expect(counts.get(hidden)).toBe(1);
    expect(counts.has(empty)).toBe(false);
  });

  it("과목마다 question_counts_by_unit 합계와 같다 (MCP 응답이 예전과 같음)", async () => {
    const counts = await countsOf(member);
    for (const s of [pub, hidden, empty]) expect(counts.get(s) ?? 0).toBe(await unitSum(member, s));
  });

  it("권한 없는 사용자에게 제한 과목은 나오지 않는다 (SECURITY INVOKER, 문항 RLS)", async () => {
    const counts = await countsOf(outsider);
    expect(counts.get(pub)).toBe(3);
    expect(counts.has(hidden)).toBe(false);
  });

  it("anon 은 실행할 수 없다", async () => {
    const { error } = await anon().schema("catalog").rpc("question_counts_by_subject");
    expect(error?.message ?? "").toMatch(/permission denied/i);
  });

  it("subjectRepo.questionCounts 가 이 함수를 읽어 숫자로 돌려준다", async () => {
    const rows = await subjectRepo(member).questionCounts();
    expect(rows.find((r) => r.subjectId === pub)).toEqual({ subjectId: pub, n: 3 });
    expect(rows.find((r) => r.subjectId === hidden)).toEqual({ subjectId: hidden, n: 1 });
  });
});
