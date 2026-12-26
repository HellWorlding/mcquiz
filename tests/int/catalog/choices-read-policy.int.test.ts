import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/db/database.types";
import { serviceDb, tempSubject, userDb } from "../helpers";

/**
 * 선지(choices) 읽기 정책 — 문항 하나를 기본 키로 확인하는 모양(2026-12-26 결정, 성능 점검 1-4)으로 바꿔도
 * 누가 어느 선지를 보는지는 전과 같아야 한다. "선지가 보인다 ⇔ 그 문항이 보인다" 를 사용자 종류마다 확인한다.
 *
 * 문항(모두 선지 4개):
 *  - nPub     공개 과목 보통 문항
 *  - cPub     공개 과목, 게시 레슨의 확인 문항
 *  - cDraft   공개 과목, 초안 레슨의 확인 문항 (편집자=관리자만)
 *  - cOrphan  공개 과목, 레슨에서 떨어진 확인 문항 (편집자=관리자만)
 *  - nHidden  제한 과목 보통 문항 (멤버·관리자만)
 *  - cHidden  제한 과목, 게시 레슨의 확인 문항 (멤버·관리자만)
 *  - nMine    개인 과목 보통 문항 (주인만, 관리자도 못 봄)
 *  - cMine    개인 과목, 레슨에서 떨어진 확인 문항 (주인=편집자만)
 * 이름·문장은 전부 지어낸 것이다.
 */
type Client = SupabaseClient<Database>;
const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
const admin = serviceDb();
const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const choices4 = [1, 2, 3, 4].map((o) => ({ ord: o, text: `선지 ${o}` }));
type QInsert = Database["catalog"]["Tables"]["questions"]["Insert"];

describe("선지 읽기 정책 (문항 키로 확인)", () => {
  const cleanups: (() => Promise<void>)[] = [];
  const cat = () => admin.schema("catalog");
  const q: Record<"nPub" | "cPub" | "cDraft" | "cOrphan" | "nHidden" | "cHidden" | "nMine" | "cMine", string> = {
    nPub: "", cPub: "", cDraft: "", cOrphan: "", nHidden: "", cHidden: "", nMine: "", cMine: "",
  };
  let member: Client, outsider: Client, owner: Client, boss: Client;

  const mustQ = async (row: QInsert) => {
    const { data, error } = await cat().from("questions").insert(row).select("id").single();
    if (error) throw error;
    const c = await cat().from("choices").insert(choices4.map((x) => ({ question_id: data.id, ...x })));
    if (c.error) throw c.error;
    return data.id;
  };
  const mustSet = async (subjectId: string, title: string) => {
    const { data, error } = await cat().from("question_sets").insert({ subject_id: subjectId, title }).select("id").single();
    if (error) throw error;
    return data.id;
  };
  const all = () => Object.values(q);

  beforeAll(async () => {
    // 공개 과목: 단원 둘, 게시·초안 레슨 하나씩
    const pub = await tempSubject("public");
    cleanups.push(pub.cleanup);
    const u = await cat().from("units").insert([{ subject_id: pub.id, title: `선지 단원 ${tag}` }, { subject_id: pub.id, title: `선지 초안 단원 ${tag}` }]).select("id");
    if (u.error) throw u.error;
    const ls = await admin.schema("curriculum").from("lessons").insert([
      { subject_id: pub.id, unit_id: u.data[0].id, title: `선지 레슨 ${tag}`, body_md: "본문", status: "published" },
      { subject_id: pub.id, unit_id: u.data[1].id, title: `선지 초안 ${tag}`, body_md: "초안", status: "draft" },
    ]).select("id, status");
    if (ls.error) throw ls.error;
    const published = ls.data.find((l) => l.status === "published")!.id;
    const draft = ls.data.find((l) => l.status === "draft")!.id;
    const pubSet = await mustSet(pub.id, `선지 세트 ${tag}`);
    q.nPub = await mustQ({ subject_id: pub.id, set_id: pubSet, ord: 1, prompt: `공개 보통 ${tag}`, correct_choice: 1 });
    q.cPub = await mustQ({ subject_id: pub.id, kind: "check", lesson_id: published, ord: 1, prompt: `게시 확인 ${tag}`, correct_choice: 1 });
    q.cDraft = await mustQ({ subject_id: pub.id, kind: "check", lesson_id: draft, ord: 1, prompt: `초안 확인 ${tag}`, correct_choice: 1 });
    q.cOrphan = await mustQ({ subject_id: pub.id, kind: "check", lesson_id: null, ord: 2, prompt: `떨어진 확인 ${tag}`, correct_choice: 1 });

    // 제한 과목: 멤버 한 명, 게시 레슨 하나
    const hidden = await tempSubject("restricted");
    cleanups.push(hidden.cleanup);
    const hiddenSet = await mustSet(hidden.id, `숨은 세트 ${tag}`);
    q.nHidden = await mustQ({ subject_id: hidden.id, set_id: hiddenSet, ord: 1, prompt: `제한 보통 ${tag}`, correct_choice: 1 });
    const hu = await cat().from("units").insert({ subject_id: hidden.id, title: `숨은 단원 ${tag}` }).select("id").single();
    if (hu.error) throw hu.error;
    const hl = await admin.schema("curriculum").from("lessons")
      .insert({ subject_id: hidden.id, unit_id: hu.data.id, title: `숨은 레슨 ${tag}`, body_md: "본문", status: "published" })
      .select("id").single();
    if (hl.error) throw hl.error;
    q.cHidden = await mustQ({ subject_id: hidden.id, kind: "check", lesson_id: hl.data.id, ord: 1, prompt: `제한 확인 ${tag}`, correct_choice: 1 });

    const m = await userDb(`choices-member-${tag}@test.local`);
    member = m.db;
    const mem = await admin.schema("access").from("subject_members").insert({ subject_id: hidden.id, user_id: m.id });
    if (mem.error) throw mem.error;
    outsider = (await userDb(`choices-outsider-${tag}@test.local`)).db;
    boss = (await userDb(`choices-admin-${tag}@test.local`, undefined, { admin: true })).db;

    // 개인 과목: 주인이 만들고, 보통 문항 하나와 레슨 없는 확인 문항 하나
    const o = await userDb(`choices-owner-${tag}@test.local`);
    owner = o.db;
    const ps = await owner.schema("catalog").rpc("ensure_personal_subject", { p_base: pub.id });
    if (ps.error) throw ps.error;
    const personal = ps.data as string;
    cleanups.push(async () => void (await cat().from("subjects").delete().eq("id", personal)));
    const mineSet = await mustSet(personal, `내 세트 ${tag}`);
    q.nMine = await mustQ({ subject_id: personal, set_id: mineSet, ord: 1, prompt: `개인 보통 ${tag}`, correct_choice: 1 });
    q.cMine = await mustQ({ subject_id: personal, kind: "check", lesson_id: null, ord: 1, prompt: `개인 확인 ${tag}`, correct_choice: 1 });
  });
  afterAll(async () => {
    for (const c of cleanups.reverse()) await c();
  });

  /** 선지를 직접 읽어 보이는 문항 id 집합과 선지 수를 센다 */
  const choiceView = async (db: Client) => {
    const { data, error } = await db.schema("catalog").from("choices").select("question_id, ord").in("question_id", all());
    expect(error).toBeNull();
    const per = new Map<string, number>();
    for (const r of data ?? []) per.set(r.question_id, (per.get(r.question_id) ?? 0) + 1);
    return per;
  };
  const questionView = async (db: Client) => {
    const { data, error } = await db.schema("catalog").from("questions").select("id").in("id", all());
    expect(error).toBeNull();
    return new Set((data ?? []).map((r) => r.id));
  };
  const names = (ids: Iterable<string>) => [...ids].map((id) => Object.entries(q).find(([, v]) => v === id)![0]).sort();

  const cases: [string, () => Client, (keyof typeof q)[]][] = [
    ["제한 과목 멤버", () => member, ["cHidden", "cPub", "nHidden", "nPub"]],
    ["제한 과목 비멤버", () => outsider, ["cPub", "nPub"]],
    ["개인 과목 주인", () => owner, ["cMine", "cPub", "nMine", "nPub"]],
    ["관리자", () => boss, ["cDraft", "cHidden", "cOrphan", "cPub", "nHidden", "nPub"]],
    ["게스트(anon)", () => anon(), ["nPub"]],
  ];

  for (const [who, client, expected] of cases) {
    it(`${who}: 보이는 선지 = 보이는 문항의 선지 전부`, async () => {
      const db = client();
      const per = await choiceView(db);
      expect(names(per.keys())).toEqual([...expected].sort());
      // 보이는 문항은 선지 4개가 모두 보인다(일부만 걸러지지 않는다)
      for (const n of per.values()) expect(n).toBe(4);
      // 문항 표와 정확히 같은 범위
      expect(names(await questionView(db))).toEqual([...expected].sort());
    });

    it(`${who}: 문항에 붙여 읽어도(embed) 같은 범위`, async () => {
      const { data, error } = await client().schema("catalog").from("questions").select("id, choices(ord)").in("id", all());
      expect(error).toBeNull();
      const rows = data ?? [];
      expect(names(rows.map((r) => r.id))).toEqual([...expected].sort());
      for (const r of rows) expect(r.choices.map((c) => c.ord).sort()).toEqual([1, 2, 3, 4]);
    });
  }

  it("다른 사람의 개인 과목 선지는 id 로 콕 집어도 0행", async () => {
    for (const db of [member, outsider, boss, anon()]) {
      const { data, error } = await db.schema("catalog").from("choices").select("id").eq("question_id", q.nMine);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
  });

  it("관리자 쓰기: 관리 과목 선지는 넣고·고치고·지우고, 개인 과목·일반 사용자는 막힌다", async () => {
    const ins = await boss.schema("catalog").from("choices").insert({ question_id: q.nHidden, ord: 5, text: `더한 선지 ${tag}` }).select("id").single();
    expect(ins.error).toBeNull();
    const id = ins.data!.id;
    const upd = await boss.schema("catalog").from("choices").update({ text: `고친 선지 ${tag}` }).eq("id", id).select("text");
    expect(upd.error).toBeNull();
    expect(upd.data).toEqual([{ text: `고친 선지 ${tag}` }]);
    const del = await boss.schema("catalog").from("choices").delete().eq("id", id).select("id");
    expect(del.error).toBeNull();
    expect(del.data).toEqual([{ id }]);

    // 관리자도 개인 과목 문항에는 선지를 넣을 수 없다
    const mine = await boss.schema("catalog").from("choices").insert({ question_id: q.nMine, ord: 5, text: "x" });
    expect(mine.error).not.toBeNull();
    // 관리자도 개인 과목 선지를 고치거나 지우지 못한다(보이지 않으니 0행)
    const mineUpd = await boss.schema("catalog").from("choices").update({ text: "x" }).eq("question_id", q.nMine).select("id");
    expect(mineUpd.error).toBeNull();
    expect(mineUpd.data).toEqual([]);
    const mineDel = await boss.schema("catalog").from("choices").delete().eq("question_id", q.nMine).select("id");
    expect(mineDel.error).toBeNull();
    expect(mineDel.data).toEqual([]);
    // 제한 과목 멤버(관리자 아님)는 그 과목 문항을 읽을 수 있어도 선지를 쓸 수 없다
    const memIns = await member.schema("catalog").from("choices").insert({ question_id: q.nHidden, ord: 5, text: "x" });
    expect(memIns.error).not.toBeNull();
    const memUpd = await member.schema("catalog").from("choices").update({ text: "x" }).eq("question_id", q.nHidden).select("id");
    expect(memUpd.error).toBeNull();
    expect(memUpd.data).toEqual([]);
    // 일반 사용자는 읽을 수 있는 문항이어도 선지를 쓸 수 없다
    const user = await outsider.schema("catalog").from("choices").insert({ question_id: q.nPub, ord: 5, text: "x" });
    expect(user.error).not.toBeNull();
    const userUpd = await outsider.schema("catalog").from("choices").update({ text: "x" }).eq("question_id", q.nPub).select("id");
    expect(userUpd.error).toBeNull();
    expect(userUpd.data).toEqual([]);
    // 주인도 개인 과목 선지를 표에 직접 쓰지 못한다(함수로만)
    const own = await owner.schema("catalog").from("choices").insert({ question_id: q.nMine, ord: 5, text: "x" });
    expect(own.error).not.toBeNull();
    // 막힌 쓰기 뒤에도 선지는 그대로 4개다
    const after = await cat().from("choices").select("question_id, text").in("question_id", [q.nPub, q.nHidden, q.nMine]);
    expect(after.error).toBeNull();
    expect(after.data!.length).toBe(12);
    expect(after.data!.every((r) => r.text !== "x")).toBe(true);
  });
});
