import { describe, expect, it } from "vitest";
import type { LessonMeta, Track } from "./lesson";
import { buildRoadmap, pickRoadmapTrack, roadmapTrackOptions, roadmapLayout, ROADMAP_STEP, ROADMAP_WIDTH } from "./roadmap";

const lesson = (id: string, unitId: string, over: Partial<LessonMeta> = {}): LessonMeta => ({
  id, subjectId: "s", unitId, trackId: null, title: id, status: "published", version: 1, updatedAt: "2026-01-01", ...over,
});
const unit = (id: string, sort: number, parentId: string | null = null) => ({ id, parentId, no: null, title: `단원 ${id}`, sort });

describe("roadmapLayout", () => {
  it("레슨이 없으면 빈 길", () => {
    expect(roadmapLayout(0)).toMatchObject({ height: 0, nodes: [], pathD: "" });
  });
  it.each([1, 3, 12, 60])("레슨 %i 개: 왼쪽·오른쪽 번갈아, 간격 일정, 폭 안", (n) => {
    const l = roadmapLayout(n);
    expect(l.nodes).toHaveLength(n);
    l.nodes.forEach((p, i) => {
      expect(p.side).toBe(i % 2 === 0 ? "left" : "right");
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(ROADMAP_WIDTH);
      expect(p.y).toBeLessThan(l.height);
      if (i > 0) expect(p.y - l.nodes[i - 1].y).toBe(ROADMAP_STEP);
      if (i > 0) expect(p.x).not.toBe(l.nodes[i - 1].x);
    });
    expect(l.pathD.startsWith("M ")).toBe(true);
    expect((l.pathD.match(/C /g) ?? []).length).toBe(n - 1);
  });
});

describe("buildRoadmap", () => {
  const units = [unit("a", 1), unit("b", 2), unit("a1", 1, "a")];
  it("단원 트리 순서로 놓고 새 단원 첫 칸을 표시한다", () => {
    const r = buildRoadmap([lesson("l3", "b"), lesson("l2", "a1"), lesson("l1", "a")], units);
    expect(r.stops.map((s) => s.lesson.id)).toEqual(["l1", "l2", "l3"]);
    expect(r.stops.map((s) => s.firstOfUnit)).toEqual([true, true, true]);
    const same = buildRoadmap([lesson("x", "a"), lesson("y", "a")], units);
    expect(same.stops.map((s) => s.firstOfUnit)).toEqual([true, false]);
    expect(r.stops[0].unitTitle).toBe("단원 a");
  });
  it("모르는 단원은 뒤", () => {
    const r = buildRoadmap([lesson("z", "zz"), lesson("l1", "a")], units);
    expect(r.stops.map((s) => s.lesson.id)).toEqual(["l1", "z"]);
    expect(r.stops[1].unitTitle).toBeNull();
  });
  it("기본 트랙이 있으면 그것만, 없으면 첫 트랙만", () => {
    const tracks: Track[] = [
      { id: "t2", subjectId: "s", name: "중급", level: 2, sort: 2 },
      { id: "t1", subjectId: "s", name: "초급", level: 1, sort: 1 },
    ];
    const withDefault = buildRoadmap([lesson("d", "a"), lesson("p", "a", { trackId: "t1" })], units, tracks);
    expect(withDefault.stops.map((s) => s.lesson.id)).toEqual(["d"]);
    const noDefault = buildRoadmap([lesson("m", "a", { trackId: "t2" }), lesson("p", "a", { trackId: "t1" })], units, tracks);
    expect(noDefault.trackId).toBe("t1");
    expect(noDefault.stops.map((s) => s.lesson.id)).toEqual(["p"]);
  });
  it("레슨이 없으면 빈 지도", () => {
    expect(buildRoadmap([], units).stops).toEqual([]);
  });
});

describe("트랙 고르기", () => {
  const units = [unit("a", 1), unit("b", 2)];
  const tracks: Track[] = [
    { id: "t2", subjectId: "s", name: "중급", level: 2, sort: 2 },
    { id: "t1", subjectId: "s", name: "초급", level: 1, sort: 1 },
    { id: "t3", subjectId: "s", name: "심화", level: 3, sort: 3 },
  ];
  const ls = [
    lesson("p1", "a", { trackId: "t1" }), lesson("p2", "b", { trackId: "t1" }),
    lesson("m1", "a", { trackId: "t2" }), lesson("m2", "b", { trackId: "t2", status: "draft" }),
  ];

  it("트랙이 하나뿐이면 선택지가 하나(화면은 숨김)", () => {
    expect(roadmapTrackOptions([lesson("x", "a")], [])).toHaveLength(1);
    expect(roadmapTrackOptions(ls.slice(0, 2), tracks)).toHaveLength(1);
  });

  it("레슨이 있는 트랙만 순서대로, 진행도는 게시된 레슨만 센다", () => {
    const opts = roadmapTrackOptions(ls, tracks, new Set(["p1", "m1", "m2"]));
    expect(opts.map((o) => [o.name, o.done, o.total])).toEqual([["초급", 1, 2], ["중급", 1, 1]]);
  });

  it("편집자(includeEmpty)에게는 빈 트랙도 보이고 초안 칸이 지도에 들어가지만 분모에는 안 들어간다", () => {
    const r = buildRoadmap(ls, units, tracks, { wanted: "t2", includeEmpty: true, completed: new Set(["m1"]) });
    expect(r.options.map((o) => o.name)).toEqual(["초급", "중급", "심화"]);
    expect(r.trackId).toBe("t2");
    expect(r.stops.map((s) => s.lesson.id)).toEqual(["m1", "m2"]);
    expect(r.options.find((o) => o.trackId === "t2")).toMatchObject({ done: 1, total: 1 });
    expect(r.options.find((o) => o.trackId === "t3")).toMatchObject({ done: 0, total: 0 });
  });

  it("?track= 값: 기본 트랙은 default, 모르는 값은 첫 선택지", () => {
    const withDefault = [lesson("d", "a"), ...ls];
    expect(buildRoadmap(withDefault, units, tracks, { wanted: "t1" }).trackId).toBe("t1");
    expect(buildRoadmap(withDefault, units, tracks, { wanted: "default" }).trackId).toBeNull();
    expect(buildRoadmap(withDefault, units, tracks, { wanted: "nope" }).trackId).toBeNull();
    expect(buildRoadmap(ls, units, tracks, { wanted: "nope" }).trackId).toBe("t1");
    expect(pickRoadmapTrack([], "t1")).toBeNull();
  });
});
