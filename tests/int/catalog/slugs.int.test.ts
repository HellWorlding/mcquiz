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
    // lesson 은 레슨 주소 구간이라 단원 키워드로 예약: 직접 넣으면 거부, 제목이 Lesson 이면 lesson-2
    expect((await cat.from("units").update({ slug: "lesson" }).eq("id", a.id)).error?.code).toBe("23514");
    expect((await unit(s.id, "Lesson")).slug).toBe("lesson-2");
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
    const { data: track, error: tErr } = await cur.from("tracks").insert({ subject_id: s.id, name: `초안 트랙 ${tag}` }).select("id").single();
    if (tErr) throw tErr;
    // 쓰기 응답(RETURNING)은 고른 열만 담으므로 거기서 고르지 않은 열(title)로 정렬할 수 없다 → 제목을 함께 받아 여기서 정렬한다
    const { data: inserted, error } = await cur.from("lessons").insert([
      // 여러 행 insert 는 PostgREST 가 행마다 빠진 열을 null 로 채우므로 두 행에 같은 열을 다 적는다
      { subject_id: s.id, unit_id: u.id, title: "Published Lesson", status: "published", track_id: null },
      { subject_id: s.id, unit_id: u.id, title: "Draft Lesson", status: "draft", track_id: track.id },
    ]).select("id, slug, title");
    if (error) throw error;
    const lessons = [...inserted].sort((a, b) => b.title.localeCompare(a.title));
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

  it("개인 과목은 my-<기본> 을 주인별로 고유하게 받고(남의 과목 수가 접미에 드러나지 않음), 공개·제한 과목은 my- 로 시작할 수 없다", async () => {
    const owner = await userDb(`slug-owner-${tag}@example.com`);
    const other = await userDb(`slug-other-${tag}@example.com`);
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
    const { data: theirs, error: tErr } = await cat.from("subjects").insert([
      { name, visibility: "personal", owner_id: other.id },
      { name: `${name}!`, visibility: "personal", owner_id: other.id },
    ]).select("id, slug");
    if (tErr) throw tErr;
    cleanups.push(async () => void (await cat.from("subjects").delete().in("id", theirs.map((t) => t.id))));
    expect(theirs.map((t) => t.slug)).toEqual([mine.slug, `${mine.slug}-2`]);
    expect((await cat.from("subjects").update({ slug: "my-taken" }).eq("id", pub.id)).error?.code).toBe("23514");
  });

  it("대분류 키워드 etc 는 예약어다: 직접 넣으면 거부, 이름이 Etc 면 etc-2", async () => {
    // 이름은 고유해야 하므로 꼬리표를 한글 글자로 바꿔 붙인다(영어 낱말은 etc 하나만 남는다)
    const hangulTag = [...tag].map((c) => String.fromCharCode(0xac00 + c.charCodeAt(0))).join("");
    const { data, error } = await cat.from("categories").insert({ name: `Etc ${hangulTag}`, sort: 99 }).select("id, slug").single();
    if (error) throw error;
    cleanups.push(async () => void (await cat.from("categories").delete().eq("id", data.id)));
    expect(data.slug).toMatch(/^etc-\d+$/);
    expect((await cat.from("categories").update({ slug: "etc" }).eq("id", data.id)).error?.code).toBe("23514");
  });

  it("apply_slugs 는 맞바꾸기를 한 트랜잭션에 하고, 하나라도 틀리면 아무것도 바꾸지 않으며, 다시 불러도 같다", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const a = await unit(s.id, "Swap A");
    const b = await unit(s.id, "Swap B");
    const swap = { units: [{ id: a.id, slug: b.slug }, { id: b.id, slug: a.slug }] };
    expect((await cat.rpc("apply_slugs", { p: swap })).data).toEqual({ categories: 0, subjects: 0, units: 2 });
    expect((await cat.rpc("apply_slugs", { p: swap })).data).toEqual({ categories: 0, subjects: 0, units: 0 });
    const bad = await cat.rpc("apply_slugs", { p: { units: [{ id: a.id, slug: "fine-one" }, { id: b.id, slug: "Bad Slug" }] } });
    expect(bad.error).not.toBeNull();
    const { data } = await cat.from("units").select("id, slug").in("id", [a.id, b.id]);
    expect(Object.fromEntries(data!.map((u) => [u.id, u.slug]))).toEqual({ [a.id]: b.slug, [b.id]: a.slug });
    // 같은 id 두 번·없는 id·개인 과목의 단원은 함수가 오류로 거부한다(아무것도 바뀌지 않음)
    expect((await cat.rpc("apply_slugs", { p: { units: [{ id: a.id, slug: "x-one" }, { id: a.id, slug: "x-two" }] } })).error).not.toBeNull();
    expect((await cat.rpc("apply_slugs", { p: { units: [{ id: crypto.randomUUID(), slug: "x-one" }] } })).error).not.toBeNull();
    const u = await userDb(`slug-apply-${tag}@example.com`);
    const { data: mine, error: mErr } = await cat.from("subjects").insert({ name: `Apply Personal ${tag}`, visibility: "personal", owner_id: u.id }).select("id").single();
    if (mErr) throw mErr;
    cleanups.push(async () => void (await cat.from("subjects").delete().eq("id", mine.id)));
    const pu = await unit(mine.id, "Personal Unit");
    expect((await cat.rpc("apply_slugs", { p: { units: [{ id: pu.id, slug: "x-one" }] } })).error).not.toBeNull();
    expect((await u.db.schema("catalog").rpc("apply_slugs", { p: swap })).error).not.toBeNull();
    expect((await u.db.schema("catalog").rpc("fill_missing_slugs", { p_dry_run: true })).error).not.toBeNull();
  });

  it("fill 은 키워드가 빈 단원·레슨을 규칙대로 채운다 (--check 는 세기만)", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const a = await unit(s.id, "Fill Me", { no: 4 });
    const { data: lesson, error } = await admin.schema("curriculum").from("lessons").insert({ subject_id: s.id, unit_id: a.id, title: "9강 Fill Lesson" }).select("id, slug").single();
    if (error) throw error;
    await cat.from("units").update({ slug: null }).eq("id", a.id);
    await admin.schema("curriculum").from("lessons").update({ slug: null }).eq("id", lesson.id);
    const dry = await cat.rpc("fill_missing_slugs", { p_dry_run: true });
    expect((dry.data as { units: number }).units).toBeGreaterThanOrEqual(1);
    expect((await cat.from("units").select("slug").eq("id", a.id).single()).data?.slug).toBeNull();
    expect((await cat.rpc("fill_missing_slugs", {})).error).toBeNull();
    expect((await admin.schema("curriculum").rpc("fill_missing_lesson_slugs", {})).error).toBeNull();
    expect((await cat.from("units").select("slug").eq("id", a.id).single()).data?.slug).toBe("ch04-fill-me");
    expect((await admin.schema("curriculum").from("lessons").select("slug").eq("id", lesson.id).single()).data?.slug).toBe(lesson.slug);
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
