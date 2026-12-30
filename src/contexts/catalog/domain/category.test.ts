import { describe, expect, it } from "vitest";
import { groupModeOverview, isLearningMode, modeHasContent, subjectLabel, validateCategoryName, validateShortName, type ModeOverviewRow } from "./category";

const row = (p: Partial<ModeOverviewRow> & Pick<ModeOverviewRow, "subjectId">): ModeOverviewRow => ({
  mode: "practice", categoryId: null, categoryName: null, categorySort: null, subjectName: `과목 ${p.subjectId}`, shortName: null,
  visibility: "public", examOnly: false, contentCount: 1, ...p,
});

describe("대분류 도메인", () => {
  it("과목 표시 이름은 짧은 이름이 먼저, 없거나 공백이면 과목 이름", () => {
    expect(subjectLabel({ name: "긴 과목 이름", shortName: "짧게" })).toBe("짧게");
    expect(subjectLabel({ name: "긴 과목 이름", shortName: "  " })).toBe("긴 과목 이름");
    expect(subjectLabel({ name: "긴 과목 이름" })).toBe("긴 과목 이름");
  });

  it("대분류 이름은 다듬고, 비었거나 40자를 넘으면 거부", () => {
    expect(validateCategoryName("  갈래 하나 ")).toEqual({ ok: true, data: "갈래 하나" });
    expect(validateCategoryName("   ").ok).toBe(false);
    expect(validateCategoryName("가".repeat(41)).ok).toBe(false);
    expect(validateCategoryName("가".repeat(40)).ok).toBe(true);
  });

  it("짧은 이름은 빈 값이면 null, 40자를 넘으면 거부", () => {
    expect(validateShortName(" ")).toEqual({ ok: true, data: null });
    expect(validateShortName(null)).toEqual({ ok: true, data: null });
    expect(validateShortName(" 줄임 ")).toEqual({ ok: true, data: "줄임" });
    expect(validateShortName("가".repeat(41)).ok).toBe(false);
  });

  it("학습 모드 판별", () => {
    expect(isLearningMode("exam")).toBe(true);
    expect(isLearningMode("quiz")).toBe(false);
    expect(isLearningMode(null)).toBe(false);
  });

  it("모드 → 대분류 → 과목으로 묶고, 대분류는 sort·이름 순, 기타는 맨 뒤", () => {
    const o = groupModeOverview([
      row({ subjectId: "s0" }),
      row({ subjectId: "s1", categoryId: "c2", categoryName: "나 갈래", categorySort: 2 }),
      row({ subjectId: "s2", categoryId: "c1", categoryName: "다 갈래", categorySort: 1, shortName: "둘" }),
      row({ subjectId: "s3", categoryId: "c3", categoryName: "가 갈래", categorySort: 2 }),
      row({ subjectId: "s4", categoryId: "c1", categoryName: "다 갈래", categorySort: 1 }),
      row({ subjectId: "s2", categoryId: "c1", categoryName: "다 갈래", categorySort: 1, mode: "exam", contentCount: 3 }),
    ]);
    expect(o.practice.map((c) => c.name)).toEqual(["다 갈래", "가 갈래", "나 갈래", null]);
    expect(o.practice[0].subjects.map((s) => s.id)).toEqual(["s2", "s4"]);
    expect(o.practice[0].subjects[0].label).toBe("둘");
    expect(o.practice[3]).toMatchObject({ id: null, subjects: [{ id: "s0", label: "과목 s0" }] });
    expect(o.exam).toEqual([{ id: "c1", name: "다 갈래", slug: null, subjects: [expect.objectContaining({ id: "s2", contentCount: 3, slug: null })] }]);
  });

  it("행이 없는 모드는 내용 없음(준비 중), 같은 과목이 두 번 와도 한 번만", () => {
    const o = groupModeOverview([row({ subjectId: "s1" }), row({ subjectId: "s1" })]);
    expect(o.practice[0].subjects).toHaveLength(1);
    expect(modeHasContent(o, "practice")).toBe(true);
    expect(modeHasContent(o, "roadmap")).toBe(false);
    expect(modeHasContent(o, "summary")).toBe(false);
    expect(modeHasContent(o, "exam")).toBe(false);
  });

  it("모르는 모드의 행은 버린다", () => {
    const o = groupModeOverview([row({ subjectId: "s1", mode: "unknown" as never })]);
    expect(Object.values(o).flat()).toEqual([]);
  });
});
