import { toUnitAttemptCounts, toUnitRoundScores } from "./round-scores";
import type { RoundScore, UnfinishedSession, UnitAttemptCount, UnitAttemptCounts, UnitProgressRow, UnitRoundScores } from "./types";

/**
 * 문제 풀기 과목 화면의 숫자 (SQL learning.practice_overview 한 번). 행 모양은 옛 RPC 들과 같다.
 * 게스트·읽을 수 없는 과목은 DB 가 빈 목록을 준다 (문항 수는 게스트도 공개 과목이면 준다).
 */
export type PracticeOverview = {
  /** 단원별 일반 문항 수 (하위 단원 미포함). 단원 없는 문항은 unitId null */
  counts: { unitId: string | null; n: number }[];
  attemptCounts: UnitAttemptCount[];
  roundScores: RoundScore[];
  progress: UnitProgressRow[];
  /** 끝내지 않은 내 퀴즈 최근 10개 (최근 순) */
  sessions: UnfinishedSession[];
};

/** 화면(PracticeStart)에 넘기는 모양. 옛 로더 다섯 개(countQuestionsByUnit·getUnitAttemptCounts·getUnitRoundScores·getUnitProgress·listUnfinishedSessions)의 결과와 같다 */
export type PracticeOverviewView = {
  /** unit_id → 문항 수. 단원 없는 문항은 "__none__" */
  unitCounts: Record<string, number>;
  unitRounds: UnitAttemptCounts;
  unitRoundScores: UnitRoundScores;
  unitProgress: UnitProgressRow[];
  sessions: UnfinishedSession[];
};

export const EMPTY_PRACTICE_OVERVIEW: PracticeOverview = { counts: [], attemptCounts: [], roundScores: [], progress: [], sessions: [] };

export function toPracticeOverviewView(o: PracticeOverview): PracticeOverviewView {
  return {
    unitCounts: Object.fromEntries(o.counts.map((c) => [c.unitId ?? "__none__", c.n])),
    unitRounds: toUnitAttemptCounts(o.attemptCounts),
    unitRoundScores: toUnitRoundScores(o.roundScores),
    unitProgress: o.progress,
    sessions: o.sessions,
  };
}
