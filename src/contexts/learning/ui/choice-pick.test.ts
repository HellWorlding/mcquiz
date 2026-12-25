import { describe, expect, it } from "vitest";
import { shuffled } from "../domain/shuffle";
import type { QuizChoice } from "../domain/types";
import { choiceMark, cleanPicks, correctOrdsOf, gradeQuiz, pendingPicksOf, pickChoice, pickTarget, shortcutIndex } from "./choice-pick";

const choices = (n: number, correct: number[]): QuizChoice[] => Array.from({ length: n }, (_, i) => ({ ord: i + 1, text: `선지 ${i + 1}`, explanation: null, is_correct: correct.includes(i + 1) }));
/** is_correct 가 빠진 옛 모양 (정답은 correct_choice 2) */
const legacy = () => ({ choices: choices(4, []).map((c) => ({ ord: c.ord, text: c.text, explanation: c.explanation })), correct_choice: 2 });
const q = (n: number, correct: number[], correct_choice: number | null = correct.length === 1 ? correct[0] : null) => ({ choices: choices(n, correct), correct_choice });

describe("correctOrdsOf · pickTarget", () => {
  it("선지의 is_correct 로 정답 ord 와 고를 개수를 센다", () => {
    expect(correctOrdsOf(q(6, [5, 1, 3]))).toEqual([1, 3, 5]);
    expect(pickTarget(q(6, [1, 3, 5]))).toBe(3);
    expect(pickTarget(q(4, [2]))).toBe(1);
  });
  it("정답 없는 문항은 하나만 고르면 된다 (지금처럼 기록하고 미채점)", () => {
    expect(correctOrdsOf(q(4, []))).toEqual([]);
    expect(pickTarget(q(4, []))).toBe(1);
  });
  it("is_correct 가 빠진 옛 모양이면 correct_choice 하나", () => {
    const old = legacy();
    expect(correctOrdsOf(old)).toEqual([2]);
    expect(pickTarget(old)).toBe(1);
  });
});

describe("pickChoice (k 개 전에는 토글, k 개가 되면 채점)", () => {
  it("단일 정답(k=1)은 누르면 바로 채점 목록", () => {
    expect(pickChoice([], 3, 1)).toEqual({ submit: [3] });
  });
  it("k=3: 고름 → 다시 누르면 해제 → 세 개째에 채점", () => {
    let s = pickChoice([], 4, 3);
    expect(s).toEqual({ pending: [4] });
    s = pickChoice([4], 2, 3);
    expect(s).toEqual({ pending: [4, 2] });
    s = pickChoice([4, 2], 4, 3);
    expect(s).toEqual({ pending: [2] });
    s = pickChoice([2], 9, 3);
    expect(s).toEqual({ pending: [2, 9] });
    expect(pickChoice([2, 9], 10, 3)).toEqual({ submit: [2, 9, 10] });
  });
  it("모두 해제하면 빈 목록 (아직 안 고름)", () => {
    expect(pickChoice([1], 1, 2)).toEqual({ pending: [] });
  });
});

describe("cleanPicks (스냅샷에서 되살린 낡은 고르는 중 목록)", () => {
  it("정답이 2개 → 1개로 바뀐 문항: 되살린 [3] 을 버려 다음 누름이 그 선지 하나로 바로 채점된다", () => {
    const picks = cleanPicks([3], [1, 2, 3, 4], 1);
    expect(picks).toEqual([]);
    expect(pickChoice(picks, 2, 1)).toEqual({ submit: [2] });
    expect(pickChoice(picks, 3, 1)).toEqual({ submit: [3] }); // 해제가 아니라 채점
  });
  it("문항에 없는 선지·중복은 버리고 target-1 개까지만 남긴다", () => {
    expect(cleanPicks([7, 2, 2, 4, 1], [1, 2, 3, 4], 3)).toEqual([2, 4]);
    expect(cleanPicks([1], [1, 2, 3, 4], 2)).toEqual([1]);
  });
  it("손질한 목록이면 pickChoice 가 target 을 넘겨 제출하지 않는다", () => {
    const picks = cleanPicks([1, 2, 3], [1, 2, 3, 4, 5], 2);
    expect(picks).toEqual([1]);
    expect(pickChoice(picks, 4, 2)).toEqual({ submit: [1, 4] });
  });
});

describe("gradeQuiz (MA12·MA13·MA14)", () => {
  it("고른 집합 = 정답 집합일 때만 정답", () => {
    const m = q(6, [1, 3]);
    expect(gradeQuiz(m, [3, 1])).toBe(true);
    expect(gradeQuiz(m, [1, 2])).toBe(false);
    expect(gradeQuiz(m, [1])).toBe(false);
  });
  it("단일 정답은 지금과 같은 결과", () => {
    expect(gradeQuiz(q(5, [2]), [2])).toBe(true);
    expect(gradeQuiz(q(5, [2]), [4])).toBe(false);
  });
  it("정답 없는 문항은 미채점(null)", () => {
    expect(gradeQuiz(q(4, []), [1])).toBeNull();
  });
  it("옛 모양(is_correct 없음)도 correct_choice 로 채점한다 — 조용히 미채점이 되지 않는다", () => {
    const old = legacy();
    expect(gradeQuiz(old, [2])).toBe(true);
    expect(gradeQuiz(old, [1])).toBe(false);
  });
  it("섞어도 화면 자리가 아니라 선지 객체의 ord 로 채점한다 (MA19)", () => {
    const m = q(6, [1, 3]);
    const order = shuffled(m.choices, 7);
    const pickedByObject = order.filter((c) => c.is_correct).map((c) => c.ord);
    expect(gradeQuiz(m, pickedByObject)).toBe(true);
    const positions = order.map((c, i) => (c.is_correct ? i + 1 : 0)).filter(Boolean);
    expect(positions).not.toEqual([1, 3]); // 이 seed 는 정답 자리를 옮긴다 — 자리를 ord 로 쓰는 버그면 아래가 정답이 된다
    expect(gradeQuiz(m, positions)).toBe(false);
  });
});

describe("choiceMark", () => {
  it("정답 선지는 고르지 않았어도 정답과 똑같이, 고른 오답만 오답, 그 밖은 표시 없음", () => {
    expect(choiceMark(true, true)).toBe("correct");
    expect(choiceMark(false, true)).toBe("wrong");
    expect(choiceMark(true, false)).toBe("correct");
    expect(choiceMark(false, false)).toBe("rest");
  });
});

describe("shortcutIndex (1~9, 0 = 10번)", () => {
  it.each([
    ["1", 0],
    ["9", 8],
    ["0", 9],
  ])("%s → %i", (k, i) => expect(shortcutIndex(k)).toBe(i));
  it("숫자 한 자리가 아니면 null", () => {
    for (const k of ["a", "10", "", "Enter", "-"]) expect(shortcutIndex(k)).toBeNull();
  });
});

describe("pendingPicksOf (탭 스냅샷의 고르는 중 목록)", () => {
  it("picks 를 읽고 정수가 아닌 값·빈 목록·중복은 버린다", () => {
    const raw = JSON.stringify({ v: 1, picks: { a: [1, 3, 3], b: [], c: ["x", 2.5], d: [7] } });
    expect(pendingPicksOf(raw)).toEqual({ a: [1, 3], d: [7] });
  });
  it("없거나 깨진 글이면 빈 객체", () => {
    expect(pendingPicksOf(null)).toEqual({});
    expect(pendingPicksOf("{")).toEqual({});
    expect(pendingPicksOf(JSON.stringify({ v: 1 }))).toEqual({});
    expect(pendingPicksOf(JSON.stringify({ picks: [1, 2] }))).toEqual({});
  });
});
