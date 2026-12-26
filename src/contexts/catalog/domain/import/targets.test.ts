import { describe, expect, it } from "vitest";
import { unitNoFromTitle, walkUnitPath } from "./targets";
import type { Unit } from "../types";
import { unitLabel } from "@/shared/labels";

describe("unitNoFromTitle", () => {
  it("기존 표기", () => {
    expect(unitNoFromTitle("파트3")).toBe(3);
    expect(unitNoFromTitle("Unit 7: Character")).toBe(7);
    expect(unitNoFromTitle("12강 기초")).toBe(12);
  });
  it("점 번호: 마지막 자리를 번호로", () => {
    expect(unitNoFromTitle("1. 머신러닝 기초")).toBe(1);
    expect(unitNoFromTitle("1.3 평가 지표")).toBe(3);
    expect(unitNoFromTitle("11.2 SQL")).toBe(2);
    expect(unitNoFromTitle("Learning")).toBeNull();
  });
  it("연도는 강 번호가 아니다 (4자리 연도, 개정·년·학년도가 붙은 숫자)", () => {
    expect(unitNoFromTitle("2022 개정 교육과정 총론")).toBeNull();
    expect(unitNoFromTitle("2015 개정 교육과정")).toBeNull();
    expect(unitNoFromTitle("2015개정 교육과정의 이해")).toBeNull();
    expect(unitNoFromTitle("2024학년도 기출")).toBeNull();
    expect(unitNoFromTitle("1999년 개정 법령")).toBeNull();
    expect(unitNoFromTitle("15 개정 교육과정")).toBeNull();
    expect(unitNoFromTitle("22년 정리")).toBeNull();
    expect(unitNoFromTitle("24학년도 대비")).toBeNull();
    // 4자리 숫자의 끝 세 자리를 번호로 읽지 않는다
    expect(unitNoFromTitle("2022 과학과 교육과정")).toBeNull();
    expect(unitNoFromTitle("2024 강의 노트")).toBeNull();
    expect(unitNoFromTitle("학회 2022 발표")).toBeNull();
    expect(unitNoFromTitle("Lesson 2024")).toBeNull();
  });
  it("연도와 진짜 번호가 같이 있으면 번호를 읽는다", () => {
    expect(unitNoFromTitle("2022 개정 교육과정 3강")).toBe(3);
    expect(unitNoFromTitle("2024학년도 1회")).toBe(1);
    expect(unitNoFromTitle("2024년 5장 정리")).toBe(5);
  });
  it("진짜 번호는 그대로", () => {
    expect(unitNoFromTitle("1강 기초")).toBe(1);
    expect(unitNoFromTitle("2장 개요")).toBe(2);
    expect(unitNoFromTitle("3. 제목")).toBe(3);
    expect(unitNoFromTitle("Lesson 4")).toBe(4);
    expect(unitNoFromTitle("제1장 총론")).toBe(1);
    expect(unitNoFromTitle("15. 개정 사항")).toBe(15);
    expect(unitNoFromTitle("Day12")).toBe(12);
    expect(unitNoFromTitle("120강 마무리")).toBe(120);
  });
  it("표지 뒤 숫자는 개정·년이 따라와도 번호다", () => {
    expect(unitNoFromTitle("Part 2 개정 교육과정의 주요 내용")).toBe(2);
    expect(unitNoFromTitle("Lesson 4 개정 사항")).toBe(4);
    expect(unitNoFromTitle("Chapter 3 년도별 기출")).toBe(3);
    expect(unitNoFromTitle("Day 1 년말 정리")).toBe(1);
    expect(unitNoFromTitle("Part 22 개정")).toBe(22);
    // 한 자리 숫자 + 개정 은 연도 약칭이 아니다
    expect(unitNoFromTitle("1 개정 교육과정 개요")).toBe(1);
  });
});

describe("unitLabel", () => {
  it("번호가 이미 있는 제목은 그대로", () => {
    expect(unitLabel(3, "1.3 평가 지표")).toBe("1.3 평가 지표");
    expect(unitLabel(7, "Unit 7: Character")).toBe("Unit 7: Character");
  });
  it("번호가 없는 제목에는 붙인다", () => {
    expect(unitLabel(3, "기초")).toBe("3강 - 기초");
    expect(unitLabel(2, "Appearance")).toBe("2. Appearance");
  });
});

describe("walkUnitPath (T-041 단원 라벨 왕복)", () => {
  const u = (id: string, title: string, no: number | null, parentId: string | null = null): Unit => ({ id, subjectId: "s", parentId, no, title, sort: no ?? 0, priority: null });
  const units = [u("a", "Learning", null), u("k1", "기초", 1, "a"), u("e2", "Appearance", 2, "a"), u("d1", "1. 머신러닝", 1), u("x1", "같은 이름", 1), u("x2", "같은 이름", 2)];
  it("정확히 같은 제목을 먼저, 없으면 `N강 - ` · `N. ` 접두를 뗀 제목으로 기존 단원을 찾는다", () => {
    expect(walkUnitPath(units, "s", ["Learning", "기초"])).toEqual({ parentId: "k1", missing: [] });
    expect(walkUnitPath(units, "s", ["Learning", "1강 - 기초"])).toEqual({ parentId: "k1", missing: [] });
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
