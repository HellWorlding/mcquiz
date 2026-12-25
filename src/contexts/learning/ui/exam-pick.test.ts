import { describe, expect, it } from "vitest";
import { toggleExamPick } from "./exam-pick";

describe("toggleExamPick (모의고사 선지 고르기)", () => {
  it("단일 정답: 누르면 고름, 다른 선지는 바꿔 고름, 같은 선지를 다시 누르면 해제", () => {
    expect(toggleExamPick([], 2, 1)).toEqual({ ords: [2] });
    expect(toggleExamPick([2], 4, 1)).toEqual({ ords: [4] });
    expect(toggleExamPick([4], 4, 1)).toEqual({ ords: [] });
  });
  it("정답 미지정(0개)은 단일처럼 하나만", () => {
    expect(toggleExamPick([1], 3, 0)).toEqual({ ords: [3] });
  });
  it("복수 정답 n개: n 개까지 더하고(오름차순), 다시 누르면 그 선지만 해제", () => {
    expect(toggleExamPick([], 5, 3)).toEqual({ ords: [5] });
    expect(toggleExamPick([5], 1, 3)).toEqual({ ords: [1, 5] });
    expect(toggleExamPick([1, 5], 3, 3)).toEqual({ ords: [1, 3, 5] });
    expect(toggleExamPick([1, 3, 5], 3, 3)).toEqual({ ords: [1, 5] });
  });
  it("n 개가 찬 상태에서 다른 선지를 누르면 바꾸지 않는다", () => {
    expect(toggleExamPick([1, 3], 2, 2)).toEqual({ full: true });
    // 되살린 답안이 n 보다 많아도(그 사이 정답 수가 줄었음) 더하지 않고, 해제는 된다
    expect(toggleExamPick([1, 2, 3], 4, 2)).toEqual({ full: true });
    expect(toggleExamPick([1, 2, 3], 2, 2)).toEqual({ ords: [1, 3] });
  });
});
