import { afterAll, describe, expect, it } from "vitest";
import { slugBase, uniqueSlug } from "@/contexts/catalog";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** 주소 키워드(주소 1/4): 새 항목 기본값(DB 트리거 = slugBase), 범위 안 고유, 옛 키워드 기록과 읽기 권한. 이름은 전부 지어낸 것이다 */
describe("주소 키워드 (slug)", () => {
  const admin = serviceDb();
  const cat = admin.schema("catalog");
  const cleanups: (() => Promise<void>)[] = [];
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });

  const unit = async (subjectId: string, title: string, extra: { no?: number; parent_id?: string; slug?: string } = {}) => {
    const { data, error } = await cat.from("units").insert({ subject_id: subjectId, title, ...extra }).select("id, slug").single();
    if (error) throw error;
    return data;
  };

  it("키워드 없이 넣은 단원은 도메인 slugBase 와 같은 키워드를 받는다", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const cases: { title: string; no?: number }[] = [
      { title: "Storage Engines", no: 1 }, { title: "02장 Query Planning" }, { title: "Chapter 3: B-Trees", no: 3 },
      { title: "Listening & Speaking: Don't Panic Now Please" }, { title: "한글만 있는 단원" }, { title: "한글 단원", no: 7 },
    ];
    for (const c of cases) {
      const row = await unit(s.id, c.title, c.no === undefined ? {} : { no: c.no });
      expect(row.slug, c.title).toBe(slugBase("unit", { name: c.title, no: c.no ?? null, id: row.id }));
    }
    const { data: subj } = await cat.from("subjects").select("id, name, slug").eq("id", s.id).single();
    expect(subj?.slug).toBe(slugBase("subject", { name: subj!.name, id: subj!.id }));
  });

  it("같은 부모 안에서 겹치면 -2, 다른 부모 아래면 그대로, 옮겨서 겹치면 -2 로 바뀌고 옛 키워드가 남는다", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const a = await unit(s.id, "Indexes");
    const b = await unit(s.id, "Indexes!");
    expect([a.slug, b.slug]).toEqual(["indexes", uniqueSlug("indexes", (x) => x === "indexes")]);
    const parent = await unit(s.id, "Joins");
    const child = await unit(s.id, "Indexes", { parent_id: parent.id });
    expect(child.slug).toBe("indexes");
    const moved = await cat.from("units").update({ parent_id: null }).eq("id", child.id).select("slug").single();
    expect(moved.data?.slug).toBe("indexes-3");
    const { data: hist } = await cat.from("slug_history").select("kind, scope_id, old_slug").eq("entity_id", child.id);
    expect(hist).toEqual([{ kind: "unit", scope_id: parent.id, old_slug: "indexes" }]);
  });

  it("형식이 틀리거나 같은 범위에서 겹치는 키워드는 DB 가 거부한다", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const a = await unit(s.id, "Alpha");
    await unit(s.id, "Beta");
    expect((await cat.from("units").update({ slug: "Bad Slug" }).eq("id", a.id)).error?.code).toBe("23514");
    expect((await cat.from("units").update({ slug: "beta" }).eq("id", a.id)).error?.code).toBe("23505");
  });

  it("레슨은 같은 단원 안에서 고유하고 제목 앞 `5강` 을 l05 로 쓴다", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const u = await unit(s.id, "Lessons Unit");
    const cur = admin.schema("curriculum");
    const { data: track, error: tErr } = await cur.from("tracks").insert({ subject_id: s.id, name: `트랙 ${tag}` }).select("id").single();
    if (tErr) throw tErr;
    const { data, error } = await cur.from("lessons").insert([
      { subject_id: s.id, unit_id: u.id, title: "5강 Query Planning" },
      { subject_id: s.id, unit_id: u.id, track_id: track.id, title: "5강 Query Planning" },
    ]).select("slug");
    if (error) throw error;
    expect(data.map((l) => l.slug).sort()).toEqual(["l05-query-planning", "l05-query-planning-2"]);
  });

  it("레슨의 옛 키워드는 curriculum.slug_history 에 남고, 그 레슨을 읽을 수 있는 사람만 찾는다", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const u = await unit(s.id, "History Unit");
    const cur = admin.schema("curriculum");
    const { data: lessons, error } = await cur.from("lessons").insert([
      { subject_id: s.id, unit_id: u.id, title: "Published Lesson", status: "published" },
      { subject_id: s.id, unit_id: u.id, title: "Draft Lesson", track_id: (await cur.from("tracks").insert({ subject_id: s.id, name: `초안 트랙 ${tag}` }).select("id").single()).data!.id },
    ]).select("id, slug").order("title", { ascending: false });
    if (error) throw error;
    for (const l of lessons) {
      const r = await cur.from("lessons").update({ slug: `${l.slug}-new` }).eq("id", l.id);
      if (r.error) throw r.error;
    }
    const { data: hist } = await cur.from("slug_history").select("entity_id, scope_id, old_slug").eq("scope_id", u.id).order("old_slug");
    expect(hist).toEqual([
      { entity_id: lessons[1].id, scope_id: u.id, old_slug: "draft-lesson" },
      { entity_id: lessons[0].id, scope_id: u.id, old_slug: "published-lesson" },
    ]);
    expect((await cat.from("slug_history").select("id").in("entity_id", lessons.map((l) => l.id))).data).toEqual([]);
    const user = await userDb(`slug-lesson-${tag}@example.com`);
    const c = user.db.schema("curriculum");
    expect((await c.rpc("resolve_old_lesson_slug", { p_unit: u.id, p_slug: "published-lesson" })).data).toBe(lessons[0].id);
    expect((await c.rpc("resolve_old_lesson_slug", { p_unit: u.id, p_slug: "draft-lesson" })).data).toBeNull();
    expect((await c.from("slug_history").insert({ entity_id: lessons[0].id, scope_id: u.id, old_slug: "fake" })).error).not.toBeNull();
  });

  it("개인 과목은 my-<기본> 을 받고, 공개·제한 과목은 my- 로 시작할 수 없다", async () => {
    const owner = await userDb(`slug-owner-${tag}@example.com`);
    const name = `Shared Name ${tag}`;
    const { data: pub, error: pErr } = await cat.from("subjects").insert({ name, visibility: "public" }).select("id, slug").single();
    if (pErr) throw pErr;
    cleanups.push(async () => void (await cat.from("subjects").delete().eq("id", pub.id)));
    const { data: mine, error: mErr } = await cat.from("subjects").insert({ name, visibility: "personal", owner_id: owner.id }).select("id, slug").single();
    if (mErr) throw mErr;
    cleanups.push(async () => void (await cat.from("subjects").delete().eq("id", mine.id)));
    expect(pub.slug).toBe(slugBase("subject", { name, id: pub.id }));
    expect(mine.slug).toBe(slugBase("subject", { name, id: mine.id, personal: true }));
    expect(mine.slug).toBe(`my-${pub.slug}`);
    expect((await cat.from("subjects").update({ slug: "my-taken" }).eq("id", pub.id)).error?.code).toBe("23514");
  });

  it("옛 키워드는 그 항목을 읽을 수 있는 사람만 찾는다 (표·함수 모두), 사용자는 기록 표에 쓸 수 없다", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const hidden = await tempSubject("restricted"); cleanups.push(hidden.cleanup);
    const open = await unit(pub.id, "Open Unit");
    const secret = await unit(hidden.id, "Secret Unit");
    for (const [id, slug] of [[open.id, "open-renamed"], [secret.id, "secret-renamed"]]) {
      const { error } = await cat.from("units").update({ slug }).eq("id", id);
      if (error) throw error;
    }
    const u = await userDb(`slug-user-${tag}@example.com`);
    const c = u.db.schema("catalog");
    expect((await c.rpc("resolve_old_slug", { p_kind: "unit", p_scope: pub.id, p_slug: "open-unit" })).data).toBe(open.id);
    expect((await c.rpc("resolve_old_slug", { p_kind: "unit", p_scope: hidden.id, p_slug: "secret-unit" })).data).toBeNull();
    const { data: rows } = await c.from("slug_history").select("entity_id").in("entity_id", [open.id, secret.id]);
    expect(rows).toEqual([{ entity_id: open.id }]);
    expect((await c.from("slug_history").insert({ kind: "unit", entity_id: open.id, scope_id: pub.id, old_slug: "fake" })).error).not.toBeNull();
    expect((await c.rpc("slug_base", { p_kind: "unit", p_name: "x", p_no: 1, p_id: open.id })).error).not.toBeNull();
  });
});
