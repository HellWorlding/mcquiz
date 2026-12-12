import { describe, expect, it } from "vitest";
import type { Lesson } from "../domain/lesson";
import { fakeDeps, learner } from "./fakes.test-util";
import { listLessonMeta, listTracks } from "./lessons";

const lesson = (id: string, trackId: string | null): Lesson => ({
  id, subjectId: "s1", unitId: `u-${id}`, trackId, title: `지어낸 레슨 ${id}`, status: "published", version: 1, updatedAt: "2026-12-13T00:00:00Z", bodyMd: "## 지어낸 본문", createdBy: null,
});

describe("레슨 메타·트랙 use case", () => {
  it("로그인하지 않으면 거부", async () => {
    const deps = fakeDeps(null, { lessons: [lesson("a", null)] });
    expect((await listLessonMeta(deps, { subjectId: "s1" })).ok).toBe(false);
    expect((await listTracks(deps, "s1")).ok).toBe(false);
  });

  it("메타에는 본문이 없고, trackId 를 주면 그 트랙(기본 트랙은 null)만", async () => {
    const deps = fakeDeps(learner, { lessons: [lesson("a", null), lesson("b", "t1")] });
    const all = await listLessonMeta(deps, { subjectId: "s1" });
    expect(all.ok && all.data.map((l) => l.id)).toEqual(["a", "b"]);
    expect(all.ok && all.data.some((l) => "bodyMd" in l)).toBe(false);
    const base = await listLessonMeta(deps, { subjectId: "s1", trackId: null });
    expect(base.ok && base.data.map((l) => l.id)).toEqual(["a"]);
  });

  it("저장소 오류는 예외가 아니라 Result 실패", async () => {
    const r = await listLessonMeta(fakeDeps(learner, { failLessons: true }), { subjectId: "s1" });
    expect(r).toEqual({ ok: false, error: "레슨 목록을 읽지 못했습니다: db down" });
  });

  it("트랙은 순서대로", async () => {
    const deps = fakeDeps(learner, { tracks: [
      { id: "t2", subjectId: "s1", name: "중급", level: 2, sort: 2 },
      { id: "t1", subjectId: "s1", name: "초급", level: 1, sort: 1 },
    ] });
    const r = await listTracks(deps, "s1");
    expect(r.ok && r.data.map((t) => t.id)).toEqual(["t1", "t2"]);
  });
});
