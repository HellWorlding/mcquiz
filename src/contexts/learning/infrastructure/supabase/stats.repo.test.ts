import { describe, expect, it } from "vitest";
import { practiceOverviewReadModel, toPracticeOverview } from "./stats.repo";
import { practiceOverview } from "../../application/stats";
import type { Db } from "@/shared/db/types";

/** learning.practice_overview 가 돌려주는 JSON 모양 (옛 RPC 의 행 모양 그대로, bigint 는 숫자) */
const sample = {
  counts: [
    { unit_id: "u1", n: 4 },
    { unit_id: null, n: 2 },
  ],
  attempt_counts: [
    { unit_id: "u1", attempts: 0, n: 3, n_correct: 0 },
    { unit_id: "u1", attempts: 1, n: 1, n_correct: 1 },
  ],
  round_scores: [{ unit_id: "u1", round_no: 1, n: 1, n_correct: 1 }],
  progress: [{ session_id: "s1", unit_id: null, covered: 3, answered: 1 }],
  sessions: [{ id: "s1", title: "가상 단원 퀴즈", position: 1, total: 3, updated_at: "2026-12-26T10:00:00.123456+00:00" }],
  hidden_unit_ids: ["u1"],
  signed_in: true,
};

/** rpc 하나만 흉내 내는 가짜 클라이언트 */
const fakeDb = (result: { data: unknown; error: { message: string } | null }, calls: unknown[][] = []) =>
  ({ schema: (s: string) => ({ rpc: async (fn: string, args: unknown) => (calls.push([s, fn, args]), result) }) }) as unknown as Db;

describe("practice_overview JSON → 도메인", () => {
  it("옛 RPC 매핑과 같은 규칙으로 바꾼다 (단원 없음은 null, 세션은 개수만)", () => {
    expect(toPracticeOverview(sample)).toEqual({
      counts: [
        { unitId: "u1", n: 4 },
        { unitId: null, n: 2 },
      ],
      attemptCounts: [
        { unitId: "u1", attempts: 0, n: 3, nCorrect: 0 },
        { unitId: "u1", attempts: 1, n: 1, nCorrect: 1 },
      ],
      roundScores: [{ unitId: "u1", roundNo: 1, n: 1, nCorrect: 1 }],
      progress: [{ sessionId: "s1", unitId: null, covered: 3, answered: 1 }],
      sessions: [{ id: "s1", title: "가상 단원 퀴즈", position: 1, total: 3, updatedAt: "2026-12-26T10:00:00.123456+00:00" }],
      hiddenUnitIds: ["u1"],
      signedIn: true,
    });
  });

  it("빠진 키·이상한 값은 빈 목록 (null 결과 포함)", () => {
    const empty = { counts: [], attemptCounts: [], roundScores: [], progress: [], sessions: [], hiddenUnitIds: [], signedIn: false };
    expect(toPracticeOverview(null)).toEqual(empty);
    expect(toPracticeOverview({ counts: "x", sessions: [null, 3], hidden_unit_ids: "u1", signed_in: "true" })).toEqual(empty);
    // 숨긴 단원 목록의 문자열 아닌 값은 버린다
    expect(toPracticeOverview({ hidden_unit_ids: ["u1", null, 3], signed_in: false }).hiddenUnitIds).toEqual(["u1"]);
  });

  it("learning 스키마의 practice_overview 를 과목 id 하나로 부르고, 화면 모양으로 바꾼다", async () => {
    const calls: unknown[][] = [];
    const view = await practiceOverview({ overview: practiceOverviewReadModel(fakeDb({ data: sample, error: null }, calls)) }, "sub-1");
    expect(calls).toEqual([["learning", "practice_overview", { p_subject: "sub-1" }]]);
    expect(view.unitCounts).toEqual({ u1: 4, __none__: 2 });
    expect(view.unitRounds).toEqual({ u1: { 0: { n: 3, correct: 0 }, 1: { n: 1, correct: 1 } } });
    expect(view.unitRoundScores).toEqual({ u1: { 1: { n: 1, correct: 1 } } });
    expect(view.unitProgress).toEqual([{ sessionId: "s1", unitId: null, covered: 3, answered: 1 }]);
    expect(view.sessions.map((s) => s.total)).toEqual([3]);
    expect([view.hiddenUnitIds, view.signedIn]).toEqual([["u1"], true]);
  });

  it("DB 오류는 던진다 (화면 오류 경계가 받는다)", async () => {
    await expect(practiceOverviewReadModel(fakeDb({ data: null, error: { message: "boom" } })).practiceOverview("s")).rejects.toThrow("boom");
  });
});
