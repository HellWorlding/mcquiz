import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/db/database.types";
import { addressRepo } from "@/contexts/catalog/server";
import { serviceDb, tempSubject, userDb } from "../helpers";

const anon = () => createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

/** 키워드 주소 해석(주소 2/4): 게스트 정의자 함수는 공개 과목만, 로그인 해석은 RLS 를 탄다. 이름은 전부 지어낸 것이다 */
describe("키워드 주소 해석", () => {
  const admin = serviceDb();
  const cat = admin.schema("catalog");
  const cleanups: (() => Promise<void>)[] = [];
  const tag = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });

  const categoryWith = async (subjectId: string) => {
    const { data, error } = await cat.from("categories").insert({ name: `__test_cat_${tag}_${Math.random().toString(36).slice(2, 6)}` }).select("id, slug").single();
    if (error) throw error;
    cleanups.push(async () => void (await cat.from("categories").delete().eq("id", data.id)));
    await cat.from("subjects").update({ category_id: data.id }).eq("id", subjectId);
    return data;
  };
  const slugOf = async (id: string) => (await cat.from("subjects").select("slug").eq("id", id).single()).data!.slug!;

  it("게스트: 공개 과목은 키워드·id·옛 키워드로 풀리고 대분류 키워드가 함께 온다", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const c = await categoryWith(s.id);
    const slug = await slugOf(s.id);
    const want = [{ subject_id: s.id, subject_slug: slug, category_id: c.id, category_slug: c.slug, exam_only: false }];
    const a = anon().schema("catalog");
    expect((await a.rpc("guest_subject_address", { p_segment: slug })).data).toEqual(want);
    expect((await a.rpc("guest_subject_address", { p_segment: s.id })).data).toEqual(want);
    await cat.from("subjects").update({ slug: `renamed-${tag}` }).eq("id", s.id);
    expect((await a.rpc("guest_subject_address", { p_segment: slug })).data).toMatchObject([{ subject_id: s.id, subject_slug: `renamed-${tag}` }]);
    expect((await a.rpc("guest_resolve_old_slug", { p_kind: "subject", p_slug: slug })).data).toBe(s.id);
    // 대분류 옛 키워드도 공개 과목이 들어 있으면 풀린다
    await cat.from("categories").update({ slug: `cat-renamed-${tag}` }).eq("id", c.id);
    expect((await a.rpc("guest_resolve_old_slug", { p_kind: "category", p_slug: c.slug! })).data).toBe(c.id);
  });

  it("게스트: 단원 옛 키워드는 범위(최상위 = 과목) 안에서 풀린다", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const { data: u } = await cat.from("units").insert({ subject_id: s.id, title: "Storage Engines", no: 1 }).select("id, slug").single();
    await cat.from("units").update({ slug: `ch01-storage-${tag}` }).eq("id", u!.id);
    const a = anon().schema("catalog");
    expect((await a.rpc("guest_resolve_old_slug", { p_kind: "unit", p_slug: u!.slug!, p_scope: s.id })).data).toBe(u!.id);
    expect((await a.rpc("guest_resolve_old_slug", { p_kind: "unit", p_slug: u!.slug! })).data).toBeNull();
  });

  it("게스트: 제한·개인 과목은 키워드·id·옛 키워드 모두 아무것도 돌려주지 않는다", async () => {
    const r = await tempSubject("restricted"); cleanups.push(r.cleanup);
    const c = await categoryWith(r.id);
    const rslug = await slugOf(r.id);
    const { id: owner } = await userDb(`addr-owner-${tag}@test.local`);
    const { data: p, error } = await cat.from("subjects").insert({ name: `__test_personal_${tag}`, visibility: "personal", owner_id: owner }).select("id, slug").single();
    if (error) throw error;
    cleanups.push(async () => void (await cat.from("subjects").delete().eq("id", p.id)));
    const a = anon().schema("catalog");
    for (const seg of [rslug, r.id, p.slug!, p.id]) expect((await a.rpc("guest_subject_address", { p_segment: seg })).data, seg).toEqual([]);
    await cat.from("subjects").update({ slug: `secret-${tag}` }).eq("id", r.id);
    expect((await a.rpc("guest_resolve_old_slug", { p_kind: "subject", p_slug: rslug })).data).toBeNull();
    await cat.from("categories").update({ slug: `secret-cat-${tag}` }).eq("id", c.id);
    expect((await a.rpc("guest_resolve_old_slug", { p_kind: "category", p_slug: c.slug! })).data).toBeNull();
    // 읽기 모델의 키워드 칸도 공개 과목만
    const rows = (await a.rpc("guest_mode_overview")).data ?? [];
    expect(rows.some((x) => x.subject_id === r.id || x.subject_id === p.id)).toBe(false);
  });

  it("로그인: 포트가 RLS 를 탄다 — 멤버가 아니면 제한 과목은 null, 개인 과목은 주인에게만 etc 로", async () => {
    const r = await tempSubject("restricted"); cleanups.push(r.cleanup);
    const c = await categoryWith(r.id);
    const rslug = await slugOf(r.id);
    const outsider = await userDb(`addr-out-${tag}@test.local`);
    const member = await userDb(`addr-mem-${tag}@test.local`);
    await admin.schema("access").from("subject_members").insert({ subject_id: r.id, user_id: member.id });
    expect(await addressRepo(outsider.db, { guest: false }).subject(rslug)).toBeNull();
    expect(await addressRepo(outsider.db, { guest: false }).subject(r.id)).toBeNull();
    expect(await addressRepo(member.db, { guest: false }).subject(rslug)).toMatchObject({ id: r.id, categorySlug: c.slug, personal: false });
    const { data: p } = await cat.from("subjects").insert({ name: `__test_personal2_${tag}`, visibility: "personal", owner_id: member.id }).select("id, slug").single();
    cleanups.push(async () => void (await cat.from("subjects").delete().eq("id", p!.id)));
    expect(await addressRepo(member.db, { guest: false }).subject(p!.slug!)).toMatchObject({ id: p!.id, personal: true, categoryId: null });
    expect(await addressRepo(outsider.db, { guest: false }).subject(p!.slug!)).toBeNull();
  });

  it("대분류 none·단원 키워드 print 는 예약(직접 넣으면 거부, 제목이 Print 면 print-2), uuid 모양 키워드는 어느 표에서나 거부", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const { data: u } = await cat.from("units").insert({ subject_id: s.id, title: "Print" }).select("id, slug").single();
    expect(u?.slug).toBe("print-2");
    expect((await cat.from("units").update({ slug: "print" }).eq("id", u!.id)).error?.code).toBe("23514");
    const uuidish = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect((await cat.from("units").update({ slug: uuidish }).eq("id", u!.id)).error?.code).toBe("23514");
    expect((await cat.from("subjects").update({ slug: uuidish }).eq("id", s.id)).error?.code).toBe("23514");
    const c = await categoryWith(s.id);
    expect((await cat.from("categories").update({ slug: uuidish }).eq("id", c.id)).error?.code).toBe("23514");
    expect((await cat.from("categories").update({ slug: "none" }).eq("id", c.id)).error?.code).toBe("23514");
    const { data: l, error } = await admin.schema("curriculum").from("lessons").insert({ subject_id: s.id, unit_id: u!.id, title: "Lesson One", body_md: "x" }).select("id").single();
    if (error) throw error;
    expect((await admin.schema("curriculum").from("lessons").update({ slug: uuidish }).eq("id", l.id)).error?.code).toBe("23514");
  });
});
