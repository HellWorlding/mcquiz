import { describe, expect, it } from "vitest";
import { correctCount, correctOrds, gradeSelection, isMultiAnswer, singleCorrectOrd } from "./answer";
import type { Choice } from "./types";

/** ord 1..n 선지. correct 에 든 ord 만 정답 */
const choices = (n: number, correct: number[]): Choice[] =>
  Array.from({ length: n }, (_, i) => ({ ord: i + 1, text: `선지${i + 1}`, explanation: `해설${i + 1}`, isCorrect: correct.includes(i + 1) }));

describe("정답 집합·정답 수·복수 여부 (MA2·MA3)", () => {
  it("정답 0개: 빈 집합, 정답 수 0, 단일 호환값 null", () => {
    const c = choices(4, []);
    expect(correctOrds(c)).toEqual([]);
    expect(correctCount(c)).toBe(0);
    expect(isMultiAnswer(c)).toBe(false);
    expect(singleCorrectOrd(c)).toBeNull();
  });
  it("정답 1개: 단일 정답, 호환값은 그 ord (MA9)", () => {
    const c = choices(5, [3]);
    expect(correctOrds(c)).toEqual([3]);
    expect(correctCount(c)).toBe(1);
    expect(isMultiAnswer(c)).toBe(false);
    expect(singleCorrectOrd(c)).toBe(3);
  });
  it("정답 k개: 복수 정답, 집합은 오름차순, 호환값 null (MA9)", () => {
    const c = choices(10, [9, 2, 5]);
    expect(correctOrds(c)).toEqual([2, 5, 9]);
    expect(correctCount(c)).toBe(3);
    expect(isMultiAnswer(c)).toBe(true);
    expect(singleCorrectOrd(c)).toBeNull();
  });
  it("isCorrect 가 없는 선지(반입 초안)는 정답이 아니다", () => {
    expect(correctOrds([{ ord: 1 }, { ord: 2, isCorrect: true }])).toEqual([2]);
  });
});

describe("선지를 섞어도 정답 표시·해설이 선지와 함께 이동 (MA19)", () => {
  /** 순서를 뒤집고 가운데를 맞바꾼 결정적 섞기 */
  const permute = <T,>(xs: T[]): T[] => {
    const r = [...xs].reverse();
    [r[1], r[2]] = [r[2], r[1]];
    return r;
  };
  it("섞은 뒤에도 정답 집합·정답 수가 같고, 정답 표시는 같은 글·해설의 선지에 붙어 있다", () => {
    const c = choices(5, [1, 4]);
    const s = permute(c);
    expect(s.map((x) => x.ord)).not.toEqual(c.map((x) => x.ord));
    expect(correctOrds(s)).toEqual([1, 4]);
    expect(correctCount(s)).toBe(2);
    expect(s.filter((x) => x.isCorrect).map((x) => [x.text, x.explanation]).sort()).toEqual([["선지1", "해설1"], ["선지4", "해설4"]]);
  });
  it("섞인 화면 위치가 아니라 원래 ord 로 채점한다", () => {
    const s = permute(choices(4, [2]));
    const pickedByPosition = s.findIndex((x) => x.isCorrect) + 1;
    expect(gradeSelection(correctOrds(s), [s[pickedByPosition - 1].ord])).toBe(true);
  });
});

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
