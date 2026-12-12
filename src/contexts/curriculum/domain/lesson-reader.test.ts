import { describe, expect, it } from "vitest";
import { clampPage, isEditingTarget } from "./lesson-reader";

describe("lesson-reader", () => {
  it("쪽 번호는 1..쪽 수 안으로", () => {
    expect(clampPage(0, 5)).toBe(1);
    expect(clampPage(9, 5)).toBe(5);
    expect(clampPage(3.7, 5)).toBe(3);
    expect(clampPage(Number.NaN, 5)).toBe(1);
    expect(clampPage(2, 0)).toBe(1);
  });
  it("글 입력 중에는 단축키를 무시", () => {
    const hit = (sel: string) => ({ closest: (s: string) => (s.includes(sel) ? {} : null) });
    expect(isEditingTarget(hit("textarea") as unknown as EventTarget)).toBe(true);
    expect(isEditingTarget({ closest: () => null } as unknown as EventTarget)).toBe(false);
    expect(isEditingTarget(null)).toBe(false);
  });
});
