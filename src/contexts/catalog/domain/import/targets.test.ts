import { describe, expect, it } from "vitest";
import { unitNoFromTitle, walkUnitPath } from "./targets";
import type { Unit } from "../types";
import { unitLabel } from "@/shared/labels";

describe("unitNoFromTitle", () => {
  it("기존 표기", () => {
    expect(unitNoFromTitle("파트3")).toBe(3);
    expect(unitNoFromTitle("Unit 7: Character")).toBe(7);
    expect(unitNoFromTitle("12강 학교 경영")).toBe(12);
  });
  it("점 번호: 마지막 자리를 번호로", () => {
    expect(unitNoFromTitle("1. 머신러닝 기초")).toBe(1);
    expect(unitNoFromTitle("1.3 평가 지표")).toBe(3);
    expect(unitNoFromTitle("11.2 SQL")).toBe(2);
    expect(unitNoFromTitle("Learning")).toBeNull();
  });
});

describe("unitLabel", () => {
  it("번호가 이미 있는 제목은 그대로", () => {
    expect(unitLabel(3, "1.3 평가 지표")).toBe("1.3 평가 지표");
    expect(unitLabel(7, "Unit 7: Character")).toBe("Unit 7: Character");
  });
  it("번호가 없는 제목에는 붙인다", () => {
    expect(unitLabel(3, "학교 경영")).toBe("3강 - 학교 경영");
    expect(unitLabel(2, "Appearance")).toBe("2. Appearance");
  });
});

describe("walkUnitPath (T-041 단원 라벨 왕복)", () => {
  const u = (id: string, title: string, no: number | null, parentId: string | null = null): Unit => ({ id, subjectId: "s", parentId, no, title, sort: no ?? 0, priority: null });
  const units = [u("a", "Learning", null), u("k1", "학교 경영", 1, "a"), u("e2", "Appearance", 2, "a"), u("d1", "1. 머신러닝", 1), u("x1", "같은 이름", 1), u("x2", "같은 이름", 2)];
  it("정확히 같은 제목을 먼저, 없으면 `N강 - ` · `N. ` 접두를 뗀 제목으로 기존 단원을 찾는다", () => {
    expect(walkUnitPath(units, "s", ["Learning", "학교 경영"])).toEqual({ parentId: "k1", missing: [] });
    expect(walkUnitPath(units, "s", ["Learning", "1강 - 학교 경영"])).toEqual({ parentId: "k1", missing: [] });
    expect(walkUnitPath(units, "s", ["Learning", "2. Appearance"])).toEqual({ parentId: "e2", missing: [] });
    // 제목 자체에 번호가 있으면 정확 일치
    expect(walkUnitPath(units, "s", ["1. 머신러닝"])).toEqual({ parentId: "d1", missing: [] });
    // 같은 제목이 여럿이면 번호가 같은 단원
    expect(walkUnitPath(units, "s", ["2강 - 같은 이름"])).toEqual({ parentId: "x2", missing: [] });
  });
  it("접두를 떼도 없으면 원래 제목(라벨 그대로)으로 만들 목록에 넣는다", () => {
    expect(walkUnitPath(units, "s", ["Learning", "3강 - 새 단원"])).toEqual({ parentId: "a", missing: ["3강 - 새 단원"] });
    expect(walkUnitPath(units, "s", ["1.3 평가 지표"])).toEqual({ parentId: null, missing: ["1.3 평가 지표"] });
  });
});
