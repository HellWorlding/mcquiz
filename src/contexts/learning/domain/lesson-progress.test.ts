import { describe, expect, it } from "vitest";
import { completedCount, isCompleted, isValidPageRecord, resumePage, roundsLeft, type LessonProgress } from "./lesson-progress";

const p = (over: Partial<LessonProgress> = {}): LessonProgress => ({
  lessonId: "l1",
  subjectId: "s1",
  lastPage: 1,
  maxPage: 1,
  pageCount: 3,
  checkRounds: 0,
  completedAt: null,
  completedReason: null,
  ...over,
});
const done = (lessonId: string) => p({ lessonId, completedAt: "2026-12-13T00:00:00Z", completedReason: "read" });

describe("isValidPageRecord", () => {
  it("1..전체 쪽 수, 정수만", () => {
    expect(isValidPageRecord(1, 1)).toBe(true);
    expect(isValidPageRecord(3, 3)).toBe(true);
    expect(isValidPageRecord(500, 500)).toBe(true);
    for (const [a, b] of [[0, 3], [4, 3], [-1, 3], [1.5, 3], [1, 0], [1, 501], [Number.NaN, 3], [1, Number.NaN]]) expect(isValidPageRecord(a, b)).toBe(false);
  });
});

describe("resumePage", () => {
  it("기록 없음은 1, 있으면 마지막으로 읽은 쪽, 레슨이 짧아졌으면 마지막 쪽", () => {
    expect(resumePage(null, 5)).toBe(1);
    expect(resumePage(p({ lastPage: 3 }), 5)).toBe(3);
    expect(resumePage(p({ lastPage: 9 }), 4)).toBe(4);
  });
});

describe("completedCount", () => {
  it("주어진 레슨 중 수료한 수만 센다(남의 레슨·중복 무시)", () => {
    expect(completedCount(["a", "b", "c", "a"], [done("a"), p({ lessonId: "b" }), done("zzz")])).toEqual({ done: 1, total: 3 });
    expect(completedCount([], [done("a")])).toEqual({ done: 0, total: 0 });
  });
});

describe("roundsLeft / isCompleted", () => {
  it("5바퀴까지 남은 수, 수료하면 0", () => {
    expect(roundsLeft(null)).toBe(5);
    expect(roundsLeft(p({ checkRounds: 3 }))).toBe(2);
    expect(roundsLeft(p({ checkRounds: 7 }))).toBe(0);
    expect(roundsLeft(done("a"))).toBe(0);
    expect(isCompleted(done("a"))).toBe(true);
    expect(isCompleted(p())).toBe(false);
    expect(isCompleted(null)).toBe(false);
  });
});
