import { describe, expect, it } from "vitest";
import { gradeSelection } from "./answer";

describe("채점: 전부 정확히 골라야 정답 (Q-25 A, MA12·MA13)", () => {
  it("단일 정답: 맞는 선지 하나면 정답, 다른 선지면 오답 (MA14 — 지금과 같다)", () => {
    expect(gradeSelection([3], [3])).toBe(true);
    expect(gradeSelection([3], [2])).toBe(false);
  });
  it("복수 정답: 집합이 같을 때만 정답, 고른 순서는 무관", () => {
    expect(gradeSelection([1, 3], [3, 1])).toBe(true);
    expect(gradeSelection([1, 3], [1])).toBe(false);
    expect(gradeSelection([1, 3], [1, 3, 4])).toBe(false);
    expect(gradeSelection([1, 3], [2, 4])).toBe(false);
  });
  it("같은 ord 를 두 번 고른 것은 한 번으로 본다", () => {
    expect(gradeSelection([1, 3], [1, 1, 3])).toBe(true);
    expect(gradeSelection([2], [2, 2])).toBe(true);
  });
  it("정답 없는 문항은 무엇을 골라도 미채점 null (MA13)", () => {
    expect(gradeSelection([], [1])).toBeNull();
    expect(gradeSelection([], [])).toBeNull();
  });
  it("고른 선지가 없으면 미채점 null (헷갈림만, MA5)", () => {
    expect(gradeSelection([1, 3], [])).toBeNull();
  });
});
