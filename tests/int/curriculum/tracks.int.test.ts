import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTrack, moveTrack, renameTrack } from "@/contexts/curriculum";
import { makeCurriculumDeps } from "@/contexts/curriculum/server";
import { tempSubject, userDb } from "../helpers";

/** 트랙 쓰기(학습 모드 19/19): 관리자만 쓰고, 멤버·바깥 사용자는 RLS 로 막힌다. 이름은 전부 지어낸 것 */
describe("트랙 만들기·이름·순서 (RLS)", () => {
  const cleanups: (() => Promise<void>)[] = [];
  const tag = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  afterAll(async () => { for (const c of cleanups.reverse()) await c(); });
  let subjectId: string;
  let boss: Awaited<ReturnType<typeof userDb>>;
  let member: Awaited<ReturnType<typeof userDb>>;
  const asUser = (u: { id: string }, isAdmin: boolean) => ({ id: u.id, email: "", displayName: null, isAdmin, aiLimit: null });

  beforeAll(async () => {
    const s = await tempSubject("public"); cleanups.push(s.cleanup);
    subjectId = s.id;
    boss = await userDb(`trk-admin-${tag}@example.com`, undefined, { admin: true });
    member = await userDb(`trk-member-${tag}@example.com`);
  });

  it("비편집자의 만들기·이름·순서는 모두 실패하고 아무것도 바뀌지 않는다", async () => {
    const adminDeps = makeCurriculumDeps(boss.db, asUser(boss, true));
    const a = await createTrack(adminDeps, { subjectId, name: "지어낸 초급" });
    const b = await createTrack(adminDeps, { subjectId, name: "지어낸 중급" });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    const memberDeps = makeCurriculumDeps(member.db, asUser(member, false));
    expect((await createTrack(memberDeps, { subjectId, name: "몰래 심화" })).ok).toBe(false);
    expect((await renameTrack(memberDeps, { subjectId, trackId: a.data.id, name: "몰래 고침" })).ok).toBe(false);
    expect((await moveTrack(memberDeps, { subjectId, trackId: b.data.id, direction: "up" })).ok).toBe(false);
    expect(await memberDeps.tracks.canEdit(subjectId)).toBe(false);

    const after = await adminDeps.tracks.list(subjectId);
    expect(after.map((t) => [t.name, t.sort])).toEqual([["지어낸 초급", a.data.sort], ["지어낸 중급", b.data.sort]]);
  });

  it("관리자는 이름을 바꾸고 순서를 옮기며, 같은 이름은 막힌다", async () => {
    const deps = makeCurriculumDeps(boss.db, asUser(boss, true));
    expect(await deps.tracks.canEdit(subjectId)).toBe(true);
    const [first, second] = await deps.tracks.list(subjectId);
    const renamed = await renameTrack(deps, { subjectId, trackId: first.id, name: "지어낸 입문" });
    expect(renamed.ok && renamed.data.name).toBe("지어낸 입문");
    const moved = await moveTrack(deps, { subjectId, trackId: second.id, direction: "up" });
    expect(moved.ok && moved.data.map((t) => t.id)).toEqual([second.id, first.id]);
    expect((await deps.tracks.list(subjectId)).map((t) => t.id)).toEqual([second.id, first.id]);
    expect((await createTrack(deps, { subjectId, name: "지어낸 입문" })).ok).toBe(false);
  });
});
