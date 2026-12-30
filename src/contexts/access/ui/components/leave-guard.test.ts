import { describe, expect, it } from "vitest";
import { keepsPage, parseLeaveGuard } from "./leave-guard";

describe("parseLeaveGuard", () => {
  it.each([
    ["quiz", "quiz"],
    ["exam", "exam"],
  ] as const)('data-leave-guard="%s" → %s 문구로 묻는다', (value, kind) => {
    expect(parseLeaveGuard(value)).toBe(kind);
  });

  it.each([undefined, null, "", "off", "QUIZ", "quiz ", "lesson"])("%j 이면 묻지 않는다 (풀이 중이 아님)", (value) => {
    expect(parseLeaveGuard(value)).toBeNull();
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
