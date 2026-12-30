import { describe, expect, it } from "vitest";
import { guardOff, keepsPage, leaveKind } from "./leave-guard";

describe("leaveKind", () => {
  it.each([
    ["/quiz", "quiz"],
    ["/quiz/", "quiz"],
    ["/exam/abc-123", "exam"],
  ] as const)("%s → %s", (path, kind) => {
    expect(leaveKind(path)).toBe(kind);
  });

  it.each(["/", "/saved", "/exam/start", "/exam/abc/result", "/learn/exam/abc", "/learn/roadmap/s/lesson/l", "/quizzes", null])("%s 는 묻지 않는다", (path) => {
    expect(leaveKind(path)).toBeNull();
  });
});

describe("keepsPage", () => {
  const base = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  it("그냥 누름은 화면을 떠난다", () => expect(keepsPage(base)).toBe(false));
  it("새 탭(⌘·Ctrl)·새 창(Shift)·가운데 버튼은 남는다", () => {
    expect(keepsPage({ ...base, metaKey: true })).toBe(true);
    expect(keepsPage({ ...base, ctrlKey: true })).toBe(true);
    expect(keepsPage({ ...base, shiftKey: true })).toBe(true);
    expect(keepsPage({ ...base, button: 1 })).toBe(true);
  });
});

describe("guardOff", () => {
  it('data-leave-guard="off" 일 때만 묻지 않는다 (결과 화면·끝난 응시)', () => {
    expect(guardOff({ dataset: { leaveGuard: "off" } })).toBe(true);
    expect(guardOff({ dataset: {} })).toBe(false);
    expect(guardOff({ dataset: { leaveGuard: "" } })).toBe(false);
  });
});
