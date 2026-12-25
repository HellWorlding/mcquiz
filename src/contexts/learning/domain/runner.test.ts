import { describe, expect, it } from "vitest";
import { carriedConfusedIds, firstUnansweredIndex, gradeQuizAnswer, normalizeSessionAnswers, questionNumberLabel, questionNumbers, unansweredCount, visibleMarks } from "./runner";

describe("원래 문항 번호", () => {
  it("단원번호.문항번호", () => {
    expect(questionNumberLabel(1, 12)).toBe("1.12");
    expect(questionNumberLabel(0, 3)).toBe("0.3");
  });
  it("단원이 없거나 no 가 null 이면 ord 만", () => {
    expect(questionNumberLabel(null, 7)).toBe("7");
    expect(questionNumberLabel(undefined, 7)).toBe("7");
  });
  it("문항 id → 라벨 (그 문항이 속한 단원의 no)", () => {
    const nos = new Map<string, number | null>([
      ["u1", 2],
      ["u2", null],
    ]);
    expect(
      questionNumbers(
        [
          { id: "a", unit_id: "u1", ord: 5 },
          { id: "b", unit_id: "u2", ord: 6 },
          { id: "c", unit_id: null, ord: 1 },
          { id: "d", unit_id: "missing", ord: 9 },
        ],
        nos,
      ),
    ).toEqual({ a: "2.5", b: "6", c: "1", d: "9" });
  });
});

describe("빼기가 저장·헷갈림을 덮는다", () => {
  it("빼기 상태면 둘 다 꺼진 것으로", () => {
    expect(visibleMarks(true, true, true)).toEqual({ saved: false, confused: false });
  });
  it("빼기가 아니면 원래 값 (되돌리기 → 원래 표시)", () => {
    expect(visibleMarks(true, false, false)).toEqual({ saved: true, confused: false });
    expect(visibleMarks(false, true, false)).toEqual({ saved: false, confused: true });
  });
});

describe("미응답", () => {
  const ids = ["q1", "q2", "q3", "q4"];
  it("답을 고르지 않은 문항만 센다 (헷갈림만 누른 문항도 미응답)", () => {
    const answers = { q1: { selectedOrds: [2] }, q2: { selectedOrds: [] }, q4: { selectedOrds: [1, 3] } };
    expect(unansweredCount(ids, answers)).toBe(2);
    expect(firstUnansweredIndex(ids, answers)).toBe(1);
  });
  it("다 풀었으면 0 / -1", () => {
    const answers = { q1: { selectedOrds: [1] }, q2: { selectedOrds: [1] }, q3: { selectedOrds: [1] }, q4: { selectedOrds: [1] } };
    expect(unansweredCount(ids, answers)).toBe(0);
    expect(firstUnansweredIndex(ids, answers)).toBe(-1);
  });
  it("아무것도 안 풀었으면 첫 문항", () => {
    expect(firstUnansweredIndex(ids, {})).toBe(0);
    expect(unansweredCount(ids, {})).toBe(4);
  });
});

describe("헷갈림은 다시 끄기 전까지 유지", () => {
  it("confusedAfter 이고 최근 풀이도 헷갈림이면 이어진다", () => {
    const stats = [
      { questionId: "a", confusedAfter: true },
      { questionId: "b", confusedAfter: true },
      { questionId: "c", confusedAfter: false },
    ];
    const attempts = [
      { questionId: "a", confused: true },
      { questionId: "b", confused: true },
      { questionId: "b", confused: false }, // 최근 풀이에서 껐다
      { questionId: "c", confused: true }, // 빼기 이전 표시 (confusedAfter false)
    ];
    expect(carriedConfusedIds(stats, attempts)).toEqual(["a"]);
  });
  it("풀이 기록이 없으면 이어지지 않는다", () => {
    expect(carriedConfusedIds([{ questionId: "a", confusedAfter: true }], [])).toEqual([]);
  });
});

describe("고른 선지 목록 (복수 정답 6/12)", () => {
  it("진행 문서: 새 모양은 정렬·중복 제거, 옛 모양 selectedOrd 하나는 목록으로, 없으면 빈 목록", () => {
    const raw = { a: { selectedOrds: [3, 1, 3], isCorrect: true, confused: false, elapsedSec: 5 }, b: { selectedOrd: 2, isCorrect: false, confused: true }, c: { selectedOrd: null, confused: true }, d: null };
    expect(normalizeSessionAnswers(raw)).toEqual({
      a: { selectedOrds: [1, 3], isCorrect: true, confused: false, elapsedSec: 5 },
      b: { selectedOrds: [2], isCorrect: false, confused: true, elapsedSec: null },
      c: { selectedOrds: [], isCorrect: null, confused: true, elapsedSec: null },
    });
    expect(normalizeSessionAnswers(null)).toEqual({});
  });
  it("채점은 선지의 is_correct 로 (MA12·MA13), 정답 표시가 빠진 선지가 있으면 미채점이 아니라 missing", () => {
    const c = (ord: number, is_correct?: boolean) => ({ ord, text: "", explanation: null, is_correct });
    expect(gradeQuizAnswer([c(1, true), c(2, false), c(3, true)], [3, 1])).toBe(true);
    expect(gradeQuizAnswer([c(1, true), c(2, false), c(3, true)], [1])).toBe(false);
    expect(gradeQuizAnswer([c(1, false), c(2, false)], [1])).toBeNull();
    expect(gradeQuizAnswer([c(1, true), c(2)], [1])).toBe("missing");
  });
});
