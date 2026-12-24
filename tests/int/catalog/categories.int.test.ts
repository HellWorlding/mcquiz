import { afterAll, describe, expect, it } from "vitest";
import { makeCatalogDeps } from "@/contexts/catalog/server";
import { createCategory, deleteCategory, modeOverview, moveCategory, renameCategory, setSubjectCategory, setSubjectShortName } from "@/contexts/catalog";
import { serviceDb, tempSubject, userDb } from "../helpers";

describe("대분류·짧은 이름·모드 읽기 모델 (D-049)", () => {
  const admin = serviceDb();
  const cleanups: (() => Promise<void>)[] = [];
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });

  const category = async (name: string, sort = 1) => {
    const { data, error } = await admin.schema("catalog").from("categories").insert({ name, sort }).select("id").single();
    if (error) throw error;
    cleanups.push(async () => void (await admin.schema("catalog").from("categories").delete().eq("id", data.id)));
    return data.id;
  };

  it("관리자가 아닌 사용자는 대분류를 만들거나 고치거나 과목에 배정할 수 없다", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const cid = await category(`갈래 쓰기 ${tag}`);
    await admin.schema("catalog").from("subjects").update({ category_id: cid }).eq("id", pub.id);
    const u = await userDb(`cat-user-${tag}@example.com`);
    const c = u.db.schema("catalog");
    expect((await c.from("categories").insert({ name: `몰래 ${tag}` })).error).not.toBeNull();
    await c.from("categories").update({ name: `바꿈 ${tag}` }).eq("id", cid);
    await c.from("categories").delete().eq("id", cid);
    await c.from("subjects").update({ category_id: null, short_name: "바꿈" }).eq("id", pub.id);
    const { data: cat } = await admin.schema("catalog").from("categories").select("name").eq("id", cid).single();
    expect(cat?.name).toBe(`갈래 쓰기 ${tag}`);
    const { data: s } = await admin.schema("catalog").from("subjects").select("category_id, short_name").eq("id", pub.id).single();
    expect(s).toEqual({ category_id: cid, short_name: null });
  });

  it("관리자는 리포지토리로 만들고·고치고·배정하고, 지우면 과목은 대분류 없음이 된다", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const a = await userDb(`cat-admin-${tag}@example.com`, undefined, { admin: true });
    const deps = makeCatalogDeps(a.db, { id: a.id, email: "", displayName: null, isAdmin: true, aiLimit: null }, { ai: null });
    const made = await deps.categories.create(`갈래 관리 ${tag}`, 3);
    cleanups.push(async () => void (await admin.schema("catalog").from("categories").delete().eq("id", made.id)));
    await deps.categories.update(made.id, { name: `갈래 관리 고침 ${tag}`, sort: 5 });
    await deps.subjects.setCategory(pub.id, made.id);
    await deps.subjects.setShortName(pub.id, `짧게 ${tag}`);
    expect((await deps.categories.list()).find((c) => c.id === made.id)).toMatchObject({ name: `갈래 관리 고침 ${tag}`, sort: 5 });
    expect(await deps.subjects.byId(pub.id, { publicOnly: false })).toMatchObject({ categoryId: made.id, shortName: `짧게 ${tag}` });
    await deps.categories.delete(made.id);
    expect((await deps.subjects.byId(pub.id, { publicOnly: false }))?.categoryId).toBeNull();
  });

  it("use case 경유: 관리자가 아닌 계정의 쓰기는 거부되고, 관리자인 척해도 RLS 가 막아 DB 는 그대로다", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const cid = await category(`갈래 유스케이스 ${tag}`, 4);
    await admin.schema("catalog").from("subjects").update({ category_id: cid }).eq("id", pub.id);
    // 옮기기가 실제 쓰기까지 가도록, 이 사용자에게 보이는 앞 순서 대분류를 하나 더 둔다
    const front = await tempSubject("public"); cleanups.push(front.cleanup);
    await admin.schema("catalog").from("subjects").update({ category_id: await category(`갈래 앞 ${tag}`, -1) }).eq("id", front.id);
    const u = await userDb(`cat-uc-user-${tag}@example.com`);
    const snapshot = async () => ({
      categories: (await admin.schema("catalog").from("categories").select("id, name, sort").like("name", `%${tag}`).order("name")).data,
      subject: (await admin.schema("catalog").from("subjects").select("category_id, short_name").eq("id", pub.id).single()).data,
    });
    const before = await snapshot();
    const writes = (deps: ReturnType<typeof makeCatalogDeps>) => [
      () => createCategory(deps, { name: `몰래 유스케이스 ${tag}` }),
      () => renameCategory(deps, { id: cid, name: `바꿈 유스케이스 ${tag}` }),
      () => moveCategory(deps, { id: cid, direction: "up" }),
      () => deleteCategory(deps, { id: cid }),
      () => setSubjectCategory(deps, { subjectId: pub.id, categoryId: null }),
      () => setSubjectShortName(deps, { subjectId: pub.id, shortName: "몰래" }),
    ];
    // 1) 실제 프로필(관리자 아님): use case 가 먼저 거부한다
    const honest = makeCatalogDeps(u.db, { id: u.id, email: "", displayName: null, isAdmin: false, aiLimit: null }, { ai: null });
    for (const w of writes(honest)) expect(await w()).toEqual({ ok: false, error: "관리자만 할 수 있습니다." });
    expect(await snapshot()).toEqual(before);
    // 2) 사용자 객체를 관리자로 속여도 세션은 그대로라 RLS 가 막는다 (만들기는 오류, 나머지는 바뀐 행 0 → 실패)
    const forged = makeCatalogDeps(u.db, { id: u.id, email: "", displayName: null, isAdmin: true, aiLimit: null }, { ai: null });
    const results = [];
    for (const w of writes(forged)) results.push(await w());
    expect(results.map((r) => r.ok)).toEqual([false, false, false, false, false, false]);
    expect(await snapshot()).toEqual(before);
  });

  it("use case 경유: 관리자는 만들고·바꾸고·옮기고·배정하고·지운다. 같은 이름과 개인 과목 배정은 한국어 문구로 거부", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const a = await userDb(`cat-uc-admin-${tag}@example.com`, undefined, { admin: true });
    const deps = makeCatalogDeps(a.db, { id: a.id, email: "", displayName: null, isAdmin: true, aiLimit: null }, { ai: null });
    const drop = (id: string) => cleanups.push(async () => void (await admin.schema("catalog").from("categories").delete().eq("id", id)));
    const first = await createCategory(deps, { name: ` 갈래 하나 ${tag} ` });
    const second = await createCategory(deps, { name: `갈래 둘 ${tag}` });
    if (!first.ok || !second.ok) throw new Error("대분류를 만들지 못했다");
    drop(first.data.id); drop(second.data.id);
    expect(first.data.name).toBe(`갈래 하나 ${tag}`);
    expect(second.data.sort).toBeGreaterThan(first.data.sort);
    expect(await createCategory(deps, { name: `갈래 하나 ${tag}` })).toEqual({ ok: false, error: `이미 있는 대분류 이름입니다: 갈래 하나 ${tag}` });
    expect(await renameCategory(deps, { id: second.data.id, name: `갈래 하나 ${tag}` })).toEqual({ ok: false, error: `이미 있는 대분류 이름입니다: 갈래 하나 ${tag}` });
    expect((await renameCategory(deps, { id: second.data.id, name: `갈래 둘 고침 ${tag}` })).ok).toBe(true);

    expect((await moveCategory(deps, { id: second.data.id, direction: "up" })).ok).toBe(true);
    const order = (await deps.categories.list()).map((c) => c.id);
    expect(order.indexOf(second.data.id)).toBeLessThan(order.indexOf(first.data.id));

    expect((await setSubjectCategory(deps, { subjectId: pub.id, categoryId: first.data.id })).ok).toBe(true);
    expect((await setSubjectShortName(deps, { subjectId: pub.id, shortName: ` 짧게 ${tag} ` })).ok).toBe(true);
    expect(await deps.subjects.byId(pub.id, { publicOnly: false })).toMatchObject({ categoryId: first.data.id, shortName: `짧게 ${tag}` });
    expect((await setSubjectShortName(deps, { subjectId: pub.id, shortName: "" })).ok).toBe(true);
    expect((await deps.subjects.byId(pub.id, { publicOnly: false }))?.shortName).toBeNull();

    const { data: personalId, error } = await a.db.schema("catalog").rpc("ensure_personal_subject", { p_base: pub.id });
    if (error) throw error;
    cleanups.push(async () => void (await admin.schema("catalog").from("subjects").delete().eq("id", personalId)));
    const personal = await setSubjectCategory(deps, { subjectId: personalId!, categoryId: first.data.id });
    expect(personal.ok === false && personal.error).toContain("개인 과목은 대분류를 가질 수 없습니다");
    expect(await setSubjectShortName(deps, { subjectId: personalId!, shortName: "개인" })).toEqual({ ok: false, error: "개인 과목에는 짧은 이름을 붙일 수 없습니다." });

    expect((await deleteCategory(deps, { id: first.data.id })).ok).toBe(true);
    expect((await deps.subjects.byId(pub.id, { publicOnly: false }))?.categoryId).toBeNull();
    expect(await deleteCategory(deps, { id: first.data.id })).toEqual({ ok: false, error: "대분류를 찾을 수 없습니다." });
  });

  it("제약: 이름 중복·빈 이름·40자 초과·공백 낀 짧은 이름·개인 과목의 대분류는 거부", async () => {
    const name = `갈래 제약 ${tag}`;
    const cid = await category(name);
    const c = admin.schema("catalog");
    expect((await c.from("categories").insert({ name })).error).not.toBeNull();
    expect((await c.from("categories").insert({ name: " " })).error).not.toBeNull();
    expect((await c.from("categories").insert({ name: "가".repeat(41) })).error).not.toBeNull();
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    expect((await c.from("subjects").update({ short_name: " 앞 공백" }).eq("id", pub.id)).error).not.toBeNull();
    expect((await c.from("subjects").update({ short_name: "" }).eq("id", pub.id)).error).not.toBeNull();
    const u = await userDb(`cat-owner-${tag}@example.com`);
    const { data: personalId, error } = await u.db.schema("catalog").rpc("ensure_personal_subject", { p_base: pub.id });
    if (error) throw error;
    cleanups.push(async () => void (await c.from("subjects").delete().eq("id", personalId)));
    expect((await c.from("subjects").update({ category_id: cid }).eq("id", personalId)).error).not.toBeNull();
  });

  it("읽기 모델: practice 는 모의고사 전용이 아닌 과목, exam 은 세트가 있는 모의고사 전용 과목, 개인 과목은 원 과목의 대분류", async () => {
    const normal = await tempSubject("public"); cleanups.push(normal.cleanup);
    const examOnly = await tempSubject("public"); cleanups.push(examOnly.cleanup);
    const empty = await tempSubject("public"); cleanups.push(empty.cleanup);
    const cid = await category(`갈래 읽기 ${tag}`, 7);
    const c = admin.schema("catalog");
    await c.from("subjects").update({ category_id: cid, short_name: `짧은 ${tag}` }).eq("id", normal.id);
    await c.from("subjects").update({ category_id: cid, exam_only: true }).eq("id", examOnly.id);
    for (const sid of [normal.id, examOnly.id]) {
      const { data: set } = await c.from("question_sets").insert({ subject_id: sid, title: "t" }).select("id").single();
      const { error } = await c.from("questions").insert([1, 2].map((ord) => ({ subject_id: sid, set_id: set!.id, ord, prompt: `지어낸 질문 ${ord}`, choice_count: 4, correct_choice: 1 })));
      if (error) throw error;
    }
    const u = await userDb(`cat-reader-${tag}@example.com`);
    const { data: personalId, error } = await u.db.schema("catalog").rpc("ensure_personal_subject", { p_base: normal.id });
    if (error) throw error;
    cleanups.push(async () => void (await c.from("subjects").delete().eq("id", personalId)));

    const { data: rows } = await u.db.schema("catalog").rpc("mode_overview");
    const of = (sid: string) => rows!.filter((r) => r.subject_id === sid).map((r) => `${r.mode}:${r.content_count}`).sort();
    // 일반 과목은 세트가 있어도 exam 행이 없다 (D-052)
    expect(of(normal.id)).toEqual(["practice:2"]);
    expect(of(examOnly.id)).toEqual(["exam:1"]);
    expect(of(empty.id)).toEqual(["practice:0"]);
    expect(of(personalId!)).toEqual(["practice:0"]);
    expect(rows!.find((r) => r.subject_id === personalId)).toMatchObject({ category_id: cid, visibility: "personal" });
    expect(rows!.find((r) => r.subject_id === empty.id)).toMatchObject({ category_id: null, category_name: null, short_name: null });
    expect(rows!.every((r) => r.mode === "practice" || r.mode === "exam")).toBe(true);

    // use case: 한 번 물어 묶는다. 다른 사용자·게스트에게 남의 개인 과목은 없다
    const mine = await modeOverview(makeCatalogDeps(u.db, { id: u.id, email: "", displayName: null, isAdmin: false, aiLimit: null }, { ai: null }));
    const cat = mine.practice.find((x) => x.id === cid)!;
    expect(cat.subjects.map((s) => s.id).sort()).toEqual([normal.id, personalId!].sort());
    expect(cat.subjects.find((s) => s.id === normal.id)?.label).toBe(`짧은 ${tag}`);
    expect(mine.roadmap).toEqual([]);
    expect(mine.summary).toEqual([]);
    const other = await userDb(`cat-other-${tag}@example.com`);
    const guestRows = (await other.db.schema("catalog").rpc("guest_mode_overview")).data!;
    const otherRows = (await other.db.schema("catalog").rpc("mode_overview")).data!;
    expect([...guestRows, ...otherRows].some((r) => r.subject_id === personalId)).toBe(false);
    expect(guestRows.filter((r) => r.subject_id === normal.id).map((r) => r.mode).sort()).toEqual(["practice"]);
    expect(guestRows.filter((r) => r.subject_id === examOnly.id).map((r) => r.mode)).toEqual(["exam"]);
  });
});
