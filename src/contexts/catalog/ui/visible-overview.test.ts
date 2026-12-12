import { describe, expect, it } from "vitest";
import { modeHasContent, type ModeOverview, type ModeSubject } from "../domain/category";
import { resolveModeStep } from "../domain/mode-step";
import { visibleOverview } from "./visible-overview";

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
    expect(resolveModeStep(v.practice, null, { showEmpty: true })).toEqual({ kind: "subject", subjectId: "a" });
    expect(resolveModeStep(v.exam, null, { showEmpty: true })).toEqual({ kind: "empty" });
  });
});
