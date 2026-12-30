import { describe, expect, it } from "vitest";
import { modeHasContent, type ModeOverview, type ModeSubject } from "./category";
import { resolveModeStep } from "./mode-step";
import { hideInOverview, visibleOverview } from "./visible-overview";

const subj = (id: string, contentCount: number): ModeSubject => ({ id, name: `과목 ${id}`, shortName: null, label: `과목 ${id}`, visibility: "public", examOnly: false, contentCount });

const overview: ModeOverview = {
  roadmap: [],
  summary: [{ id: "c1", name: "갈래", subjects: [subj("a", 0)] }],
  practice: [
    { id: "c1", name: "갈래", subjects: [subj("a", 3), subj("b", 0)] },
    { id: null, name: null, subjects: [subj("c", 0)] },
  ],
  exam: [{ id: "c1", name: "갈래", subjects: [subj("a", 0)] }],
};

describe("visibleOverview", () => {
  it("일반 사용자: 내용 0 과목과 비게 된 대분류를 모든 모드에서 뺀다", () => {
    const v = visibleOverview(overview, { showEmpty: false });
    expect(v.practice).toEqual([{ id: "c1", name: "갈래", subjects: [subj("a", 3)] }]);
    expect(v.summary).toEqual([]);
    expect(v.exam).toEqual([]);
  });

  it("일반 사용자: 볼 과목이 전부 내용 0 인 모드는 홈에서 준비 중", () => {
    const v = visibleOverview(overview, { showEmpty: false });
    expect(modeHasContent(v, "practice")).toBe(true);
    expect(modeHasContent(v, "summary")).toBe(false);
    expect(modeHasContent(v, "exam")).toBe(false);
  });

  it("관리자: 그대로 둔다", () => {
    const v = visibleOverview(overview, { showEmpty: true });
    expect(v).toEqual(overview);
    expect(modeHasContent(v, "exam")).toBe(true);
  });

  it("목록 단계는 거른 결과를 다시 거르지 않고 쓴다 (홈과 같은 판단)", () => {
    const v = visibleOverview(overview, { showEmpty: false });
    expect(resolveModeStep(v.practice, null, { showEmpty: true })).toMatchObject({ kind: "subject", subjectId: "a" });
    expect(resolveModeStep(v.exam, null, { showEmpty: true })).toEqual({ kind: "empty" });
  });
});

describe("hideInOverview (개인 숨기기, D-053)", () => {
  const ov: ModeOverview = {
    roadmap: [],
    summary: [],
    practice: [
      { id: "c1", name: "갈래1", subjects: [subj("a", 3), subj("b", 2)] },
      { id: "c2", name: "갈래2", subjects: [subj("c", 1)] },
      { id: null, name: null, subjects: [subj("d", 1)] },
    ],
    exam: [{ id: "c1", name: "갈래1", subjects: [subj("a", 1)] }],
  };
  it("숨긴 것이 없으면 그대로", () => {
    expect(hideInOverview(ov, { categoryIds: [], subjectIds: [] })).toBe(ov);
  });
  it("숨긴 대분류의 과목은 모든 모드에서 빠진다", () => {
    const v = hideInOverview(ov, { categoryIds: ["c1"], subjectIds: [] });
    expect(v.practice.map((c) => c.id)).toEqual(["c2", null]);
    expect(v.exam).toEqual([]);
  });
  it("숨긴 과목만 빠지고, 비게 된 대분류도 빠진다", () => {
    const v = hideInOverview(ov, { categoryIds: [], subjectIds: ["a", "c"] });
    expect(v.practice).toEqual([{ id: "c1", name: "갈래1", subjects: [subj("b", 2)] }, { id: null, name: null, subjects: [subj("d", 1)] }]);
    expect(v.exam).toEqual([]);
  });
  it("숨기고 과목이 하나만 남으면 모드 목록 단계는 그 과목으로 넘긴다 (첫 화면 → /learn/<mode> 가 과목 화면으로)", () => {
    const v = hideInOverview(ov, { categoryIds: ["c2"], subjectIds: ["a", "d"] });
    expect(resolveModeStep(v.practice, null, { showEmpty: true })).toMatchObject({ kind: "subject", subjectId: "b" });
    expect(modeHasContent(v, "practice")).toBe(true);
  });
});
