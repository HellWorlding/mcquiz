import { describe, expect, it } from "vitest";
import { EMPTY_PRACTICE_OVERVIEW, toPracticeOverviewView } from "./practice-overview";
import { toUnitAttemptCounts, toUnitRoundScores } from "./round-scores";

describe("문제 풀기 화면 숫자 → 화면 모양", () => {
  it("빈 결과는 빈 화면 값", () => {
    expect(toPracticeOverviewView(EMPTY_PRACTICE_OVERVIEW)).toEqual({ unitCounts: {}, unitRounds: {}, unitRoundScores: {}, unitProgress: [], sessions: [], hiddenUnitIds: [], signedIn: false });
  });

  it("단원 없는 문항 수는 __none__, 풀이 분포·회독 점수는 옛 변환과 같은 값", () => {
    const attemptCounts = [
      { unitId: "u1", attempts: 0, n: 3, nCorrect: 0 },
      { unitId: "u1", attempts: 2, n: 1, nCorrect: 1 },
      { unitId: null, attempts: 1, n: 2, nCorrect: 1 },
    ];
    const roundScores = [
      { unitId: "u1", roundNo: 1, n: 1, nCorrect: 0 },
      { unitId: "u1", roundNo: 2, n: 1, nCorrect: 1 },
      { unitId: null, roundNo: 1, n: 2, nCorrect: 1 },
    ];
    const progress = [{ sessionId: "s1", unitId: "u1", covered: 4, answered: 2 }];
    const sessions = [{ id: "s1", title: "가상 단원", position: 2, total: 4, updatedAt: "2026-12-26T10:00:00+00:00" }];
    const view = toPracticeOverviewView({
      counts: [
        { unitId: "u1", n: 4 },
        { unitId: null, n: 2 },
      ],
      attemptCounts,
      roundScores,
      progress,
      sessions,
      hiddenUnitIds: ["u1"],
      signedIn: true,
    });
    expect(view.unitCounts).toEqual({ u1: 4, __none__: 2 });
    expect(view.unitRounds).toEqual(toUnitAttemptCounts(attemptCounts));
    expect(view.unitRounds).toEqual({ u1: { 0: { n: 3, correct: 0 }, 2: { n: 1, correct: 1 } }, __none__: { 1: { n: 2, correct: 1 } } });
    expect(view.unitRoundScores).toEqual(toUnitRoundScores(roundScores));
    expect(view.unitProgress).toBe(progress);
    expect(view.sessions).toBe(sessions);
    // 숨긴 단원·로그인 여부는 그대로 넘긴다 (하위 펼치기는 화면이 단원 트리로)
    expect(view.hiddenUnitIds).toEqual(["u1"]);
    expect(view.signedIn).toBe(true);
  });
});
