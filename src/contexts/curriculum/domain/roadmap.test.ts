import { describe, expect, it } from "vitest";
import type { LessonMeta, Track } from "./lesson";
import { buildRoadmap, roadmapLayout, ROADMAP_STEP, ROADMAP_WIDTH } from "./roadmap";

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
