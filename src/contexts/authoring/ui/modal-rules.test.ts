import { describe, expect, it } from "vitest";
import { FOCUSABLE, inertOthers, isFormLocked, lockScroll, nextTabTarget } from "./modal-rules";

describe("nextTabTarget (포커스 트랩)", () => {
  it("포커스 가능한 요소가 없으면 시트 자체에 붙잡는다", () => {
    expect(nextTabTarget({ count: 0, at: -1, shift: false })).toBe("box");
  });
  it("마지막에서 Tab 은 처음으로, 처음에서 Shift+Tab 은 마지막으로", () => {
    expect(nextTabTarget({ count: 3, at: 2, shift: false })).toBe("first");
    expect(nextTabTarget({ count: 3, at: 0, shift: true })).toBe("last");
  });
  it("시트 밖·제목에 있으면 안으로 끌어들인다", () => {
    expect(nextTabTarget({ count: 3, at: -1, shift: false })).toBe("first");
    expect(nextTabTarget({ count: 3, at: -1, shift: true })).toBe("last");
  });
  it("중간은 기본 동작", () => {
    expect(nextTabTarget({ count: 3, at: 1, shift: false })).toBeNull();
    expect(nextTabTarget({ count: 3, at: 1, shift: true })).toBeNull();
  });
  it("숨김 input 은 포커스 대상에서 뺀다", () => {
    expect(FOCUSABLE).toContain(":not([type=hidden])");
  });
});

describe("inertOthers", () => {
  it("나머지에 inert 를 걸고 닫을 때 복원한다. 원래 inert 인 것은 그대로", () => {
    const keep = { inert: false };
    const a = { inert: false };
    const b = { inert: true };
    const undo = inertOthers([keep, a, b], keep);
    expect(keep.inert).toBe(false);
    expect(a.inert).toBe(true);
    undo();
    expect(a.inert).toBe(false);
    expect(b.inert).toBe(true);
  });
});

describe("lockScroll", () => {
  it("잠그고 이전 값으로 복원한다", () => {
    const s = { overflow: "auto" };
    const undo = lockScroll(s);
    expect(s.overflow).toBe("hidden");
    undo();
    expect(s.overflow).toBe("auto");
  });
});

describe("isFormLocked", () => {
  it("저장 중에만 잠긴다", () => {
    expect(isFormLocked(true)).toBe(true);
    expect(isFormLocked(false)).toBe(false);
  });
});
