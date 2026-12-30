import { describe, expect, it } from "vitest";
import type { ModeCategory, ModeSubject } from "./category";
import { categoryParam, resolveModeStep, visibleModeCategories } from "./mode-step";

/** 일반 사용자 (내용 0 과목 숨김) */
const HIDE = { showEmpty: false };

const subj = (id: string): ModeSubject => ({ id, name: `과목 ${id}`, shortName: null, label: `과목 ${id}`, visibility: "public", examOnly: false, contentCount: 3 });
const cat = (id: string | null, ...subjectIds: string[]): ModeCategory => ({ id, name: id ? `갈래 ${id}` : null, subjects: subjectIds.map(subj) });

describe("모드 목록 단계 고르기", () => {
  it("볼 수 있는 과목이 없으면 준비 중", () => {
    expect(resolveModeStep([], undefined, HIDE)).toEqual({ kind: "empty" });
    expect(resolveModeStep([cat("a")], undefined, HIDE)).toEqual({ kind: "empty" });
  });

  it("대분류가 둘 이상이면 대분류 카드, 과목 없는 대분류는 뺀다", () => {
    const step = resolveModeStep([cat("a", "s1"), cat("b"), cat(null, "s2")], undefined, HIDE);
    expect(step.kind).toBe("categories");
    if (step.kind === "categories") expect(step.categories.map((c) => c.id)).toEqual(["a", null]);
  });

  it("대분류가 하나면 대분류 단계를 건너뛰고 과목 카드", () => {
    expect(resolveModeStep([cat("a", "s1", "s2"), cat("b")], undefined, HIDE)).toEqual({ kind: "subjects", category: cat("a", "s1", "s2"), skippedCategories: true });
  });

  it("대분류도 과목도 하나면 과목 화면으로 바로", () => {
    expect(resolveModeStep([cat(null, "s1")], undefined, HIDE)).toMatchObject({ kind: "subject", subjectId: "s1" });
  });

  it("고른 대분류의 과목 카드, 과목이 하나면 과목 화면으로", () => {
    const list = [cat("a", "s1", "s2"), cat("b", "s3"), cat(null, "s4", "s5")];
    expect(resolveModeStep(list, "a", HIDE)).toEqual({ kind: "subjects", category: list[0], skippedCategories: false });
    expect(resolveModeStep(list, "b", HIDE)).toMatchObject({ kind: "subject", subjectId: "s3" });
    // 숨기기 모드(noSkip): 과목이 하나 남아도 과목 카드 단계에 머문다
    expect(resolveModeStep(list, "b", { ...HIDE, noSkip: true })).toMatchObject({ kind: "subjects", category: { subjects: [{ id: "s3" }] } });
    expect(resolveModeStep(list, "none", HIDE)).toEqual({ kind: "subjects", category: list[2], skippedCategories: false });
  });

  it("볼 수 없는 대분류 값은 없는 것과 똑같이 missing", () => {
    expect(resolveModeStep([cat("a", "s1"), cat("b", "s2")], "hidden", HIDE)).toEqual({ kind: "missing" });
    expect(resolveModeStep([cat("a", "s1"), cat("b")], "b", HIDE)).toEqual({ kind: "missing" });
    expect(resolveModeStep([], "a", HIDE)).toEqual({ kind: "missing" });
  });

  it("내용 수 0 과목은 관리자에게만, 그래서 빈 대분류도 숨는다", () => {
    const empty = (id: string): ModeSubject => ({ ...subj(id), contentCount: 0 });
    const list: ModeCategory[] = [
      { id: "a", name: "갈래 a", subjects: [subj("s1"), empty("s2")] },
      { id: "b", name: "갈래 b", subjects: [empty("s3")] },
    ];
    expect(visibleModeCategories(list, { showEmpty: false }).map((c) => [c.id, c.subjects.map((s) => s.id)])).toEqual([["a", ["s1"]]]);
    expect(visibleModeCategories(list, { showEmpty: true })).toEqual(list);
    // 숨긴 뒤 기준으로 건너뛴다: 일반 사용자는 대분류 하나·과목 하나라 과목 화면으로 바로
    expect(resolveModeStep(list, undefined, HIDE)).toMatchObject({ kind: "subject", subjectId: "s1" });
    expect(resolveModeStep(list, "b", HIDE)).toEqual({ kind: "missing" });
    expect(resolveModeStep(list, null, { showEmpty: true }).kind).toBe("categories");
    expect(resolveModeStep(list, "b", { showEmpty: true })).toMatchObject({ kind: "subject", subjectId: "s3" });
  });

  it("대분류 칸: 키워드·etc·id·옛 ?cat= 값을 모두 받고, 하나 남은 과목은 그 주소로", () => {
    const keyed: ModeCategory[] = [
      { ...cat("c1", "s1", "s2"), slug: "cs" },
      { id: null, name: null, subjects: [{ ...subj("s3"), slug: "physics" }] },
      { ...cat("c2", "s4"), slug: null },
    ];
    expect(resolveModeStep(keyed, "cs", HIDE)).toMatchObject({ kind: "subjects", category: { id: "c1" } });
    expect(resolveModeStep(keyed, "c1", HIDE)).toMatchObject({ kind: "subjects", category: { id: "c1" } });
    expect(resolveModeStep(keyed, "etc", HIDE)).toEqual({ kind: "subject", subjectId: "s3", address: { category: "etc", subject: "physics" } });
    expect(resolveModeStep(keyed, "none", HIDE)).toMatchObject({ kind: "subject", subjectId: "s3" });
    // 키워드가 빈 대분류·과목은 id 칸
    expect(resolveModeStep(keyed, "c2", HIDE)).toEqual({ kind: "subject", subjectId: "s4", address: { category: "c2", subject: "s4" } });
    expect(resolveModeStep(keyed, "ai", HIDE)).toEqual({ kind: "missing" });
  });

  it("주소 값: 대분류 없음은 none", () => {
    expect(categoryParam({ id: null })).toBe("none");
    expect(categoryParam({ id: "abc" })).toBe("abc");
  });
});
