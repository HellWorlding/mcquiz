import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/db/database.types";
import { serviceDb, tempSubject, userDb } from "./helpers";

/**
 * 제한 과목 누출 검사 (PRD-learning-modes 3절).
 * 제한 과목 하나와 그 과목만 든 대분류를 만들고, ① 권한 없는 로그인 사용자 ② anon 키 ③ 게스트용 읽기 모델 함수로
 * 새 표·함수를 조회해 제한 과목 id·이름·대분류 id·이름이 한 번도 나오지 않는지 본다.
 * 표·함수·도구를 더하는 조각은 아래 probes 에 한 줄씩 더한다. 이름은 전부 지어낸 것이다.
 */
type Client = SupabaseClient<Database>;
type Probe = { name: string; run: (db: Client) => PromiseLike<{ data: unknown; error: unknown }> };

const probes: Probe[] = [
  { name: "catalog.categories 표", run: (db) => db.schema("catalog").from("categories").select("*") },
  { name: "catalog.subjects 표 (category_id·short_name 포함)", run: (db) => db.schema("catalog").from("subjects").select("*") },
  { name: "catalog.mode_overview()", run: (db) => db.schema("catalog").rpc("mode_overview") },
  { name: "catalog.guest_mode_overview()", run: (db) => db.schema("catalog").rpc("guest_mode_overview") },
];

const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

describe("제한 과목 누출 검사", () => {
  const admin = serviceDb();
  const cleanups: (() => Promise<void>)[] = [];
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let secrets: string[] = [];
  let hidden: { subjectId: string; categoryId: string };
  let open: { subjectId: string; subjectName: string; categoryId: string; categoryName: string };
  let outsider: Client;
  let member: Client;

  const category = async (name: string) => {
    const { data, error } = await admin.schema("catalog").from("categories").insert({ name, sort: 1 }).select("id").single();
    if (error) throw error;
    cleanups.push(async () => void (await admin.schema("catalog").from("categories").delete().eq("id", data.id)));
    return data.id;
  };
  const fill = async (subjectId: string, categoryId: string, shortName: string) => {
    const { error } = await admin.schema("catalog").from("subjects").update({ category_id: categoryId, short_name: shortName }).eq("id", subjectId);
    if (error) throw error;
    const { data: set } = await admin.schema("catalog").from("question_sets").insert({ subject_id: subjectId, title: `세트 ${tag}` }).select("id").single();
    const { error: qErr } = await admin.schema("catalog").from("questions").insert({ subject_id: subjectId, set_id: set!.id, ord: 1, prompt: `지어낸 질문 ${tag}`, choice_count: 4, correct_choice: 1 });
    if (qErr) throw qErr;
  };

  beforeAll(async () => {
    const res = await tempSubject("restricted"); cleanups.push(res.cleanup);
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const hiddenCategoryName = `숨은 갈래 ${tag}`;
    const hiddenShortName = `숨은 짧은 이름 ${tag}`;
    const openCategoryName = `열린 갈래 ${tag}`;
    hidden = { subjectId: res.id, categoryId: await category(hiddenCategoryName) };
    open = { subjectId: pub.id, subjectName: pub.name, categoryId: await category(openCategoryName), categoryName: openCategoryName };
    await fill(res.id, hidden.categoryId, hiddenShortName);
    await fill(pub.id, open.categoryId, `열린 짧은 이름 ${tag}`);
    secrets = [res.id, res.name, hidden.categoryId, hiddenCategoryName, hiddenShortName];

    outsider = (await userDb(`leak-outsider-${tag}@example.com`)).db;
    const m = await userDb(`leak-member-${tag}@example.com`);
    member = m.db;
    const { error } = await admin.schema("access").from("subject_members").insert({ subject_id: res.id, user_id: m.id });
    if (error) throw error;
  });
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });

  const expectNoLeak = async (db: Client, opts: { mayFail: boolean }) => {
    for (const p of probes) {
      const { data, error } = await p.run(db);
      if (!opts.mayFail) expect(error, p.name).toBeNull();
      const text = JSON.stringify({ data, error });
      for (const s of secrets) expect(text.includes(s), `${p.name} 에 제한 과목 정보(${s})가 보임`).toBe(false);
    }
  };

  it("① 권한 없는 로그인 사용자에게 제한 과목과 그 대분류가 보이지 않는다", async () => {
    await expectNoLeak(outsider, { mayFail: false });
    // 검사가 헛돌지 않는지: 공개 과목과 그 대분류는 보인다
    const { data: cats } = await outsider.schema("catalog").from("categories").select("id").in("id", [hidden.categoryId, open.categoryId]);
    expect(cats?.map((c) => c.id)).toEqual([open.categoryId]);
    const { data: rows } = await outsider.schema("catalog").rpc("mode_overview");
    const mine = rows!.filter((r) => r.subject_id === open.subjectId);
    expect(mine.map((r) => r.mode).sort()).toEqual(["exam", "practice"]);
    expect(mine[0]).toMatchObject({ category_id: open.categoryId, category_name: open.categoryName, content_count: 1 });
  });

  it("② anon 키로는 대분류 표·로그인용 읽기 모델을 못 읽고, 어디에도 제한 과목이 없다", async () => {
    const a = anon();
    await expectNoLeak(a, { mayFail: true });
    const cats = await a.schema("catalog").from("categories").select("id");
    expect(cats.data ?? []).toEqual([]);
    expect(cats.error).not.toBeNull();
    expect((await a.schema("catalog").rpc("mode_overview")).error).not.toBeNull();
    const { error } = await a.schema("catalog").from("categories").insert({ name: `몰래 ${tag}` });
    expect(error).not.toBeNull();
  });

  it("③ 게스트용 읽기 모델은 누가 불러도 공개 과목만 돌려준다 (anon·로그인·service role)", async () => {
    for (const db of [anon(), outsider, member, admin]) {
      const { data, error } = await db.schema("catalog").rpc("guest_mode_overview");
      expect(error).toBeNull();
      expect(data!.every((r) => r.visibility === "public")).toBe(true);
      const text = JSON.stringify(data);
      for (const s of secrets) expect(text.includes(s)).toBe(false);
      expect(data!.some((r) => r.subject_id === open.subjectId && r.category_name === open.categoryName)).toBe(true);
    }
  });

  it("검사 자체 확인: 멤버에게는 제한 과목과 그 대분류가 보인다", async () => {
    const { data: cats } = await member.schema("catalog").from("categories").select("id").in("id", [hidden.categoryId, open.categoryId]);
    expect(cats?.map((c) => c.id).sort()).toEqual([hidden.categoryId, open.categoryId].sort());
    const { data: rows } = await member.schema("catalog").rpc("mode_overview");
    expect(rows!.some((r) => r.subject_id === hidden.subjectId && r.category_id === hidden.categoryId)).toBe(true);
  });

  it("멤버에서 빠지면 그 대분류도 바로 사라진다", async () => {
    const m = await userDb(`leak-leaver-${tag}@example.com`);
    await admin.schema("access").from("subject_members").insert({ subject_id: hidden.subjectId, user_id: m.id });
    expect((await m.db.schema("catalog").from("categories").select("id").eq("id", hidden.categoryId)).data).toHaveLength(1);
    await admin.schema("access").from("subject_members").delete().eq("subject_id", hidden.subjectId).eq("user_id", m.id);
    await expectNoLeak(m.db, { mayFail: false });
  });
});
