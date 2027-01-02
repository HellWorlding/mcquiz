import { describe, expect, it } from "vitest";
import { partialUnitIds, toggleUnitSelection } from "./unit-selection";

// 1 ─ 1a, 1b(─ 1b-i, 1b-ii), 1c   /   2
const leaf = (id: string) => ({ id, children: [] });
const tree = [
  { id: "1", children: [leaf("1a"), { id: "1b", children: [leaf("1b-i"), leaf("1b-ii")] }, leaf("1c")] },
  leaf("2"),
];
const ids = (s: Set<string>) => [...s].sort();

describe("toggleUnitSelection", () => {
  it("상위를 켜면 하위 전체가 켜진다", () => {
    expect(ids(toggleUnitSelection(tree, new Set(), "1"))).toEqual(["1", "1a", "1b", "1b-i", "1b-ii", "1c"]);
  });

  it("상위를 켠 뒤 하위 하나를 끄면 상위도 꺼지고 나머지 하위는 남는다", () => {
    const all = toggleUnitSelection(tree, new Set(), "1");
    expect(ids(toggleUnitSelection(tree, all, "1c"))).toEqual(["1a", "1b", "1b-i", "1b-ii"]);
  });

  it("손자를 끄면 부모와 조부모가 함께 꺼진다", () => {
    const all = toggleUnitSelection(tree, new Set(), "1");
    expect(ids(toggleUnitSelection(tree, all, "1b-ii"))).toEqual(["1a", "1b-i", "1c"]);
  });

  it("형제가 모두 켜지면 상위가 다시 켜진다(여러 단계)", () => {
    let s = toggleUnitSelection(tree, new Set(), "1");
    s = toggleUnitSelection(tree, s, "1b-ii");
    expect(ids(toggleUnitSelection(tree, s, "1b-ii"))).toEqual(["1", "1a", "1b", "1b-i", "1b-ii", "1c"]);
  });

  it("형제가 다 켜지지 않으면 상위는 꺼진 채다", () => {
    expect(ids(toggleUnitSelection(tree, new Set(), "1a"))).toEqual(["1a"]);
  });

  it("상위를 끄면 하위 전체가 꺼지고 다른 대단원은 그대로다", () => {
    let s = toggleUnitSelection(tree, new Set(), "1");
    s = toggleUnitSelection(tree, s, "2");
    expect(ids(toggleUnitSelection(tree, s, "1"))).toEqual(["2"]);
  });

  it("없는 id 는 그대로 돌려준다", () => {
    expect(ids(toggleUnitSelection(tree, new Set(["2"]), "x"))).toEqual(["2"]);
  });
});

describe("partialUnitIds", () => {
  it("일부만 켜진 상위를 모두 찾는다", () => {
    expect(ids(partialUnitIds(tree, new Set(["1b-i"])))).toEqual(["1", "1b"]);
  });
  it("전부 켜졌거나 아무것도 없으면 비어 있다", () => {
    expect(ids(partialUnitIds(tree, new Set(["1", "1a", "1b", "1b-i", "1b-ii", "1c"])))).toEqual([]);
    expect(ids(partialUnitIds(tree, new Set()))).toEqual([]);
  });
});
