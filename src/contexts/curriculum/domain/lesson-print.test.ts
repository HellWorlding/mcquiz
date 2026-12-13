import { describe, expect, it } from "vitest";
import type { Lesson, Track } from "./lesson";
import type { SummaryUnitRef } from "./summary";
import { buildPrintLessons, printPath } from "./lesson-print";

const S = "11111111-2222-4333-8444-555555555555";
const units: SummaryUnitRef[] = [
  { id: "u1", parentId: null, no: null, title: "1장", sort: 1 },
  { id: "u2", parentId: "u1", no: null, title: "가 절", sort: 1 },
  { id: "u3", parentId: null, no: null, title: "2장", sort: 2 },
];
const tracks: Track[] = [
  { id: "t1", subjectId: S, name: "기본", level: 1, sort: 1 },
  { id: "t2", subjectId: S, name: "심화", level: 2, sort: 2 },
];
const lesson = (id: string, unitId: string, trackId: string | null, status: "published" | "draft" = "published", bodyMd = "## 쪽\n글"): Lesson => ({
  id, subjectId: S, unitId, trackId, title: `레슨 ${id}`, status, version: 1, updatedAt: "", bodyMd, createdBy: null,
});

describe("buildPrintLessons", () => {
  it("단원 순서 → 트랙 순서 → 입력 순서", () => {
    const out = buildPrintLessons([lesson("c", "u3", null), lesson("b", "u2", "t2"), lesson("a", "u2", "t1"), lesson("d", "u2", null)], units, tracks, { editor: false });
    expect(out.map((l) => l.id)).toEqual(["d", "a", "b", "c"]);
    expect(out[1]).toMatchObject({ unitPath: ["1장", "가 절"], trackName: "기본" });
  });
  it("학습자에게는 초안을 뺀다, 편집자는 초안 표시와 함께 본다", () => {
    const rows = [lesson("a", "u1", null, "draft"), lesson("b", "u1", null)];
    expect(buildPrintLessons(rows, units, tracks, { editor: false }).map((l) => l.id)).toEqual(["b"]);
    expect(buildPrintLessons(rows, units, tracks, { editor: true }).map((l) => [l.id, l.status])).toEqual([["a", "draft"], ["b", "published"]]);
  });
  it("본문을 쪽으로 나눈다. 모르는 단원은 맨 뒤·빈 경로", () => {
    const out = buildPrintLessons([lesson("x", "none", null), lesson("a", "u1", null, "published", "## 하나\n가\n\n## 둘\n나")], units, tracks, { editor: true });
    expect(out[0].pages).toHaveLength(2);
    expect(out[1]).toMatchObject({ id: "x", unitPath: [] });
  });
});

describe("printPath", () => {
  it("모드별 주소", () => {
    expect(printPath("roadmap", S)).toBe(`/learn/roadmap/${S}/print`);
    expect(printPath("summary", S)).toBe(`/learn/summary/${S}/print`);
  });
});
