import { describe, expect, it } from "vitest";
import type { Lesson } from "../domain/lesson";
import { fakeDeps, learner } from "./fakes.test-util";
import { getLesson, lessonForDialogue, listLessonMeta, listTracks } from "./lessons";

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
    expect(r).toEqual({ ok: false, error: "레슨 목록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요." });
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

describe("문답용 레슨 (lessonForDialogue)", () => {
  it("로그인하지 않으면 거부", async () => {
    expect((await lessonForDialogue(fakeDeps(null, { lessons: [lesson("a", null)] }), "a")).ok).toBe(false);
  });

  it("읽히는 레슨은 본문과 단원을, 작성자 같은 나머지는 빼고 돌려준다", async () => {
    const r = await lessonForDialogue(fakeDeps(learner, { lessons: [lesson("a", null)] }), "a");
    expect(r).toEqual({ ok: true, data: { id: "a", subjectId: "s1", unitId: "u-a", title: "지어낸 레슨 a", bodyMd: "## 지어낸 본문" } });
  });

  it("읽을 수 없으면(RLS 가 숨긴 초안·권한 없는 과목) null, 저장소 오류는 Result 실패", async () => {
    expect(await lessonForDialogue(fakeDeps(learner), "hidden")).toEqual({ ok: true, data: null });
    expect(await lessonForDialogue(fakeDeps(learner, { failLessons: true }), "a")).toEqual({ ok: false, error: "레슨을 읽지 못했습니다. 잠시 뒤 다시 시도하세요." });
  });
});

describe("책 보기용 레슨 (getLesson)", () => {
  it("본문 포함 한 편. 로그인 필요, 읽을 수 없으면 null, 저장소 오류는 Result 실패", async () => {
    const r = await getLesson(fakeDeps(learner, { lessons: [lesson("a", null)] }), "a");
    expect(r.ok && r.data?.bodyMd).toBe("## 지어낸 본문");
    expect((await getLesson(fakeDeps(null, { lessons: [lesson("a", null)] }), "a")).ok).toBe(false);
    expect(await getLesson(fakeDeps(learner), "hidden")).toEqual({ ok: true, data: null });
    expect(await getLesson(fakeDeps(learner, { failLessons: true }), "a")).toEqual({ ok: false, error: "레슨을 읽지 못했습니다. 잠시 뒤 다시 시도하세요." });
  });
});
