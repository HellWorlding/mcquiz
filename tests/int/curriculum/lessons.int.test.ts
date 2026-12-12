import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listLessonMeta } from "@/contexts/curriculum";
import { makeCurriculumDeps } from "@/contexts/curriculum/server";
import { serviceDb, tempSubject, userDb } from "../helpers";

/** curriculum 표의 RLS·제약·읽기 모델 (학습 모드 7/19). 문장은 전부 지어낸 것이다 */
describe("레슨·트랙·요약 (curriculum)", () => {
  const admin = serviceDb();
  const cur = () => admin.schema("curriculum");
  const cleanups: (() => Promise<void>)[] = [];
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });

  const unit = async (subjectId: string, title = `단원 ${tag}`) => {
    const { data, error } = await admin.schema("catalog").from("units").insert({ subject_id: subjectId, title }).select("id").single();
    if (error) throw error;
    return data.id;
  };
  const lesson = async (subjectId: string, unitId: string, status: "draft" | "published", trackId: string | null = null) => {
    const { data, error } = await cur().from("lessons").insert({ subject_id: subjectId, unit_id: unitId, track_id: trackId, title: `지어낸 레슨 ${status}`, body_md: `## 지어낸 본문 ${tag}`, status }).select("id").single();
    if (error) throw error;
    return data.id;
  };

  let restricted: string;
  let u1: string;
  let published: string;
  let draft: string;
  let member: Awaited<ReturnType<typeof userDb>>;
  let outsider: Awaited<ReturnType<typeof userDb>>;
  let boss: Awaited<ReturnType<typeof userDb>>;

  beforeAll(async () => {
    const s = await tempSubject("restricted"); cleanups.push(s.cleanup);
    restricted = s.id;
    u1 = await unit(restricted);
    const u2 = await unit(restricted, `둘째 단원 ${tag}`);
    published = await lesson(restricted, u1, "published");
    draft = await lesson(restricted, u2, "draft");
    await cur().from("summaries").insert([
      { subject_id: restricted, body: { conclusion: "지어낸 결론" }, status: "published" },
      { subject_id: restricted, unit_id: u1, body: { conclusion: "지어낸 초안" }, status: "draft" },
    ]);
    await cur().from("tracks").insert({ subject_id: restricted, name: `초급 ${tag}`, level: 1 });
    member = await userDb(`cur-member-${tag}@example.com`);
    outsider = await userDb(`cur-outsider-${tag}@example.com`);
    boss = await userDb(`cur-admin-${tag}@example.com`, undefined, { admin: true });
    const { error } = await admin.schema("access").from("subject_members").insert({ subject_id: restricted, user_id: member.id });
    if (error) throw error;
  });

  it("멤버는 게시된 레슨·요약만, 권한 없는 사용자는 아무것도 못 읽는다", async () => {
    const m = member.db.schema("curriculum");
    expect((await m.from("lessons").select("id").eq("subject_id", restricted)).data?.map((r) => r.id)).toEqual([published]);
    expect((await m.from("summaries").select("status").eq("subject_id", restricted)).data).toEqual([{ status: "published" }]);
    expect((await m.from("tracks").select("id").eq("subject_id", restricted)).data).toHaveLength(1);
    const o = outsider.db.schema("curriculum");
    for (const table of ["lessons", "summaries", "tracks"] as const) {
      const { data, error } = await o.from(table).select("id").eq("subject_id", restricted);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
  });

  it("관리자는 초안도 읽고 쓰며, 관리자가 아니면 쓰기가 막힌다", async () => {
    const a = boss.db.schema("curriculum");
    expect((await a.from("lessons").select("id").eq("subject_id", restricted)).data?.map((r) => r.id).sort()).toEqual([published, draft].sort());
    const m = member.db.schema("curriculum");
    expect((await m.from("lessons").insert({ subject_id: restricted, unit_id: u1, title: "몰래", track_id: null })).error).not.toBeNull();
    const upd = await m.from("lessons").update({ title: "몰래 고침" }).eq("id", published).select("id");
    expect(upd).toMatchObject({ error: null, data: [] }); // RLS: 0행
    const del = await m.from("lessons").delete().eq("id", published).select("id");
    expect(del).toMatchObject({ error: null, data: [] });
    expect((await m.from("tracks").insert({ subject_id: restricted, name: "몰래" })).error).not.toBeNull();
    const { data } = await cur().from("lessons").select("title").eq("id", published).single();
    expect(data?.title).toBe("지어낸 레슨 published");
    const { error } = await a.from("lessons").update({ status: "published" }).eq("id", draft);
    expect(error).toBeNull();
    expect((await m.from("lessons").select("id").eq("id", draft)).data).toHaveLength(1);
    await a.from("lessons").update({ status: "draft" }).eq("id", draft);
  });

  it("개인 과목 주인은 자기 과목에 쓰고 초안도 읽으며, 관리자·다른 사람에게는 안 보인다", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const owner = await userDb(`cur-owner-${tag}@example.com`);
    const { data: pid, error } = await owner.db.schema("catalog").rpc("ensure_personal_subject", { p_base: pub.id });
    if (error) throw error;
    cleanups.push(async () => void (await admin.schema("catalog").from("subjects").delete().eq("id", pid)));
    const pu = await unit(pid);
    const o = owner.db.schema("curriculum");
    const ins = await o.from("lessons").insert({ subject_id: pid, unit_id: pu, title: "내 레슨", body_md: "## 지어낸 내 본문" }).select("id, status").single();
    expect(ins.error).toBeNull();
    expect(ins.data?.status).toBe("draft");
    expect((await o.from("lessons").select("id").eq("subject_id", pid)).data).toHaveLength(1);
    expect((await boss.db.schema("curriculum").from("lessons").select("id").eq("subject_id", pid)).data).toEqual([]);
    expect((await boss.db.schema("curriculum").from("lessons").insert({ subject_id: pid, unit_id: pu, title: "관리자", track_id: null })).error).not.toBeNull();
    expect((await outsider.db.schema("curriculum").from("lessons").select("id").eq("subject_id", pid)).data).toEqual([]);
    // 남의 과목(공개 과목)에는 쓸 수 없다
    const pubUnit = await unit(pub.id);
    expect((await o.from("lessons").insert({ subject_id: pub.id, unit_id: pubUnit, title: "남의 과목" })).error).not.toBeNull();
    // 자기 레슨을 update 로 남의 과목에 옮길 수 없다
    expect((await o.from("lessons").update({ subject_id: pub.id, unit_id: pubUnit }).eq("id", ins.data!.id)).error).not.toBeNull();
    expect((await cur().from("lessons").select("subject_id").eq("id", ins.data!.id).single()).data?.subject_id).toBe(pid);
  });

  it("작성자(created_by)는 로그인 사용자 본인으로 고정되고 고칠 수 없다", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const owner = await userDb(`cur-author-${tag}@example.com`);
    const { data: pid, error } = await owner.db.schema("catalog").rpc("ensure_personal_subject", { p_base: pub.id });
    if (error) throw error;
    cleanups.push(async () => void (await admin.schema("catalog").from("subjects").delete().eq("id", pid)));
    const o = owner.db.schema("curriculum");
    const ins = await o.from("lessons").insert({ subject_id: pid, unit_id: await unit(pid), title: "위조", created_by: boss.id }).select("id, created_by").single();
    expect(ins.error).toBeNull();
    expect(ins.data?.created_by).toBe(owner.id);
    await o.from("lessons").update({ created_by: boss.id }).eq("id", ins.data!.id);
    expect((await cur().from("lessons").select("created_by").eq("id", ins.data!.id).single()).data?.created_by).toBe(owner.id);
    // service_role(auth.uid() 없음)은 준 값을 그대로 둔다
    const svc = await cur().from("lessons").insert({ subject_id: pid, unit_id: await unit(pid), title: "스크립트", created_by: boss.id }).select("created_by").single();
    expect(svc.data?.created_by).toBe(boss.id);
  });

  it("제약: 단원×트랙 한 편(기본 트랙 포함), 다른 과목의 단원·트랙 거부, 200KB, 레슨 있는 트랙은 못 지움, updated_at 갱신", async () => {
    const other = await tempSubject("public"); cleanups.push(other.cleanup);
    const otherUnit = await unit(other.id);
    const { data: otherTrack } = await cur().from("tracks").insert({ subject_id: other.id, name: "남의 트랙" }).select("id").single();
    const c = cur().from("lessons");
    expect((await c.insert({ subject_id: restricted, unit_id: u1, title: "둘째 편" })).error?.code).toBe("23505");
    expect((await c.insert({ subject_id: restricted, unit_id: otherUnit, title: "남의 단원" })).error).not.toBeNull();
    expect((await c.insert({ subject_id: restricted, unit_id: u1, track_id: otherTrack!.id, title: "남의 트랙" })).error).not.toBeNull();
    expect((await c.insert({ subject_id: restricted, unit_id: await unit(restricted), title: "긴 본문", body_md: "a".repeat(204801) })).error).not.toBeNull();
    const { data: tr } = await cur().from("tracks").insert({ subject_id: restricted, name: `중급 ${tag}`, level: 2 }).select("id").single();
    const inTrack = await lesson(restricted, u1, "draft", tr!.id); // 같은 단원이라도 트랙이 다르면 다른 칸
    expect((await cur().from("tracks").delete().eq("id", tr!.id)).error).not.toBeNull();
    const before = (await c.select("updated_at").eq("id", inTrack).single()).data!.updated_at;
    await c.update({ title: "고친 제목" }).eq("id", inTrack);
    expect((await c.select("updated_at").eq("id", inTrack).single()).data!.updated_at > before).toBe(true);
    await c.delete().eq("id", inTrack);
    expect((await cur().from("summaries").insert({ subject_id: restricted, body: {} })).error?.code).toBe("23505"); // 과목 전체 결론은 한 편
    expect((await cur().from("summaries").insert({ subject_id: restricted, body: [] })).error).not.toBeNull();
    // 요약 본문도 200KB 까지
    expect((await cur().from("summaries").insert({ subject_id: restricted, unit_id: await unit(restricted), body: { x: "a".repeat(204800) } })).error).not.toBeNull();
  });

  it("과목당 트랙은 20개까지", async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    const { error } = await cur().from("tracks").insert(Array.from({ length: 20 }, (_, i) => ({ subject_id: s.id, name: `트랙 ${i}` })));
    expect(error).toBeNull();
    const over = await cur().from("tracks").insert({ subject_id: s.id, name: "스물한째" });
    expect(over.error?.message).toContain("track_limit");
  });

  it("메타 조회는 본문 없이 돌려주고, 학습자에게는 게시된 것만", async () => {
    const deps = makeCurriculumDeps(member.db, { id: member.id, email: "", displayName: null, isAdmin: false, aiLimit: null });
    const r = await listLessonMeta(deps, { subjectId: restricted, trackId: null });
    expect(r.ok && r.data.map((l) => l.id)).toEqual([published]);
    expect(r.ok && Object.keys(r.data[0]).includes("bodyMd")).toBe(false);
  });

  it("읽기 모델: roadmap 은 게시 레슨 수, summary 는 게시 요약 수 — 관리자의 초안은 세지 않는다", async () => {
    for (const db of [member.db, boss.db]) {
      const { data, error } = await db.schema("catalog").rpc("mode_overview");
      expect(error).toBeNull();
      const mine = data!.filter((r) => r.subject_id === restricted);
      expect(mine.find((r) => r.mode === "roadmap")?.content_count).toBe(1);
      expect(mine.find((r) => r.mode === "summary")?.content_count).toBe(1);
    }
    const { data: out } = await outsider.db.schema("catalog").rpc("mode_overview");
    expect(out!.some((r) => r.subject_id === restricted)).toBe(false);
  });

  it("게스트 읽기 모델은 공개 과목의 게시된 레슨·요약만 센다", async () => {
    const pub = await tempSubject("public"); cleanups.push(pub.cleanup);
    const pu = await unit(pub.id);
    await lesson(pub.id, pu, "published");
    await lesson(pub.id, await unit(pub.id), "draft");
    const guest = async () => {
      const { data, error } = await admin.schema("catalog").rpc("guest_mode_overview");
      expect(error).toBeNull();
      return data!;
    };
    let data = await guest();
    expect(data.find((r) => r.subject_id === pub.id && r.mode === "roadmap")?.content_count).toBe(1);
    expect(data.some((r) => r.subject_id === pub.id && r.mode === "summary")).toBe(false);
    expect(data.some((r) => r.subject_id === restricted)).toBe(false);
    const { error } = await cur().from("summaries").insert([
      { subject_id: pub.id, body: { conclusion: "지어낸 공개 결론" }, status: "published" },
      { subject_id: pub.id, unit_id: pu, body: { conclusion: "지어낸 공개 초안" }, status: "draft" },
    ]);
    expect(error).toBeNull();
    data = await guest();
    expect(data.find((r) => r.subject_id === pub.id && r.mode === "summary")?.content_count).toBe(1);
  });
});
