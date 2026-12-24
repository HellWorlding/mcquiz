import { describe, expect, it } from "vitest";
import { expandHiddenUnits, groupHidden, isHiddenKind, isUuid, pruneTree, withoutHiddenSections, withoutHiddenUnits } from "./hidden";

const units = [
  { id: "a", parentId: null },
  { id: "a1", parentId: "a" },
  { id: "a1x", parentId: "a1" },
  { id: "b", parentId: null },
  { id: "b1", parentId: "b" },
];

describe("개인 숨기기 순수 함수 (D-053)", () => {
  it("종류별로 모은다", () => {
    expect(groupHidden([{ kind: "category", targetId: "c" }, { kind: "subject", targetId: "s" }, { kind: "unit", targetId: "u" }, { kind: "unit", targetId: "v" }])).toEqual({ categoryIds: ["c"], subjectIds: ["s"], unitIds: ["u", "v"] });
  });
  it("숨긴 단원은 하위 단원까지 번진다", () => {
    expect([...expandHiddenUnits(units, ["a"])].sort()).toEqual(["a", "a1", "a1x"]);
    expect([...expandHiddenUnits(units, ["a1"])].sort()).toEqual(["a1", "a1x"]);
  });
  it("목록에 없는 id(지워진 단원·다른 과목)는 무시한다", () => {
    expect(expandHiddenUnits(units, ["zzz"]).size).toBe(0);
    expect([...expandHiddenUnits(units, ["zzz", "b1"])]).toEqual(["b1"]);
  });
  it("숨긴 것이 없으면 그대로", () => {
    expect(withoutHiddenUnits(units, [])).toEqual(units);
  });
  it("숨긴 단원과 하위를 뺀 목록", () => {
    expect(withoutHiddenUnits(units, ["a1"]).map((u) => u.id)).toEqual(["a", "b", "b1"]);
  });
  it("종류·uuid 검사", () => {
    expect(isHiddenKind("unit")).toBe(true);
    expect(isHiddenKind("question")).toBe(false);
    expect(isUuid("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isUuid("abc")).toBe(false);
  });
  it("트리에서 숨긴 가지를 뺀다", () => {
    const tree = [{ id: "a", children: [{ id: "a1", children: [] }] }, { id: "b", children: [] }];
    expect(pruneTree(tree, new Set(["a1"]))).toEqual([{ id: "a", children: [] }, { id: "b", children: [] }]);
    expect(pruneTree(tree, new Set(["a", "a1"]))).toEqual([{ id: "b", children: [] }]);
  });
  it("요약에서 숨긴 단원의 칸만 뺀다", () => {
    const view = { sections: [{ unitId: "a" }, { unitId: null }, { unitId: "b" }] };
    expect(withoutHiddenSections(view, new Set(["a"])).sections).toEqual([{ unitId: null }, { unitId: "b" }]);
    expect(withoutHiddenSections(view, new Set())).toBe(view);
  });
});
