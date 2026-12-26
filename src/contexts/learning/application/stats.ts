import { toUnitAttemptCounts, toUnitRoundScores } from "../domain/round-scores";
import { rankSubjectsByActivity, solvedSubjectsOnly } from "../domain/subject-rank";
import type { QuestionStat, RoundScore, SubjectActivity, UnitAttemptCount, UnitAttemptCounts, UnitProgressRow, UnitRoundScores } from "../domain/types";
import { err, ok, type Result } from "@/shared/result";
import type { LearningDeps, PracticeOverviewReadModel } from "./ports";
import { toPracticeOverviewView, type PracticeOverviewView } from "../domain/practice-overview";

/** 사용자×문항 집계. 게스트는 빈 목록 */
export async function questionStats(deps: LearningDeps, subjectId: string): Promise<QuestionStat[]> {
  if (!deps.user) return [];
  return deps.stats.questionStats(subjectId);
}

/** 문항별 풀이 횟수 (퀴즈 범위 "N회 미만" 필터용) */
export async function attemptCounts(deps: LearningDeps, subjectId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const s of await questionStats(deps, subjectId)) out[s.questionId] = s.attemptCount;
  return out;
}

export async function unitRoundScores(deps: LearningDeps, subjectId: string): Promise<RoundScore[]> {
  if (!deps.user) return [];
  return deps.stats.unitRoundScores(subjectId);
}

/** 화면용: unit_id → 회독 k → { n, correct } */
export async function unitRoundScoreMap(deps: LearningDeps, subjectId: string): Promise<UnitRoundScores> {
  return toUnitRoundScores(await unitRoundScores(deps, subjectId));
}

export async function unitAttemptCounts(deps: LearningDeps, subjectId: string): Promise<UnitAttemptCount[]> {
  if (!deps.user) return [];
  return deps.stats.unitAttemptCounts(subjectId);
}

/** 화면용: unit_id → 풀이 횟수 k → { n, correct } (옛 UnitRounds) */
export async function unitAttemptCountMap(deps: LearningDeps, subjectId: string): Promise<UnitAttemptCounts> {
  return toUnitAttemptCounts(await unitAttemptCounts(deps, subjectId));
}

export async function unitProgress(deps: LearningDeps, subjectId: string): Promise<UnitProgressRow[]> {
  if (!deps.user) return [];
  return deps.stats.unitProgress(subjectId);
}

/**
 * 문제 풀기 과목 화면의 숫자 한 번에: 단원별 문항 수·풀이 분포·회독 점수·이어서 풀기 진행·끝내지 않은 퀴즈.
 * 옛 다섯 읽기(unitAttemptCountMap·unitRoundScoreMap·unitProgress·listUnfinishedSessions + Catalog 문항 수)와 같은 값이다.
 * 게스트는 DB 가 사용자 값을 비워 준다(문항 수만). 사용자 조회를 기다리지 않으므로 deps 에 user 가 없다
 */
export async function practiceOverview(deps: { overview: PracticeOverviewReadModel }, subjectId: string): Promise<PracticeOverviewView> {
  return toPracticeOverviewView(await deps.overview.practiceOverview(subjectId));
}

/** 과목별 내 활동 (시작 화면 정렬용) */
export async function subjectActivity(deps: LearningDeps): Promise<SubjectActivity[]> {
  if (!deps.user) return [];
  return deps.stats.subjectActivity();
}

/** 과목 목록을 최근 활동순(최근 풀이·저장·모의고사 응시 → 약점 많음 → 만든 순)으로. 게스트는 활동이 없어 만든 순 */
export async function rankSubjects<T extends { id: string; createdAt: string }>(deps: LearningDeps, subjects: T[]): Promise<Result<T[]>> {
  try {
    return ok(rankSubjectsByActivity(subjects, await subjectActivity(deps)));
  } catch (e) {
    return err(e instanceof Error ? e.message : "과목 활동을 불러오지 못했습니다");
  }
}

/** 저장함 과목 선택지: 최근 활동순으로 정렬하되 한 문제도 풀지 않은(직접 저장도 없는) 과목은 뺀다. 게스트는 활동이 없어 빈 목록 */
export async function rankSolvedSubjects<T extends { id: string; createdAt: string }>(deps: LearningDeps, subjects: T[]): Promise<Result<T[]>> {
  try {
    const act = await subjectActivity(deps);
    return ok(solvedSubjectsOnly(rankSubjectsByActivity(subjects, act), act));
  } catch (e) {
    return err(e instanceof Error ? e.message : "과목 활동을 불러오지 못했습니다");
  }
}
