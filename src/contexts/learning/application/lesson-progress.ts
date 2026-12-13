import { err, ok, type Result } from "@/shared/result";
import { isValidPageRecord, type LatestLesson, type LessonProgress } from "../domain/lesson-progress";
import type { LearningDeps } from "./ports";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const LESSON_NOT_FOUND = "lesson_not_found";
export const INVALID_PAGE = "invalid_page";
export const NO_CHECK_QUESTIONS = "no_check_questions";
export const LOGIN_REQUIRED = "login_required";

/** 읽은 쪽을 기록한다. 확인 문항이 없는 레슨은 마지막 쪽에서 수료(DB 가 판정). 게스트는 기록하지 않는다 */
export async function recordLessonPage(deps: LearningDeps, input: { lessonId: string; page: number; pageCount: number }): Promise<Result<LessonProgress | null>> {
  if (!deps.user) return ok(null);
  if (!isValidPageRecord(input.page, input.pageCount)) return err(INVALID_PAGE);
  try {
    return ok(await deps.lessonProgress.recordPage(input.lessonId, input.page, input.pageCount));
  } catch (e) {
    return err(msg(e));
  }
}

/** 개념 확인 한 바퀴를 마쳤다고 알린다. 바퀴 인정·수료는 DB 가 풀이 기록으로 판정해 돌려준다. 게스트는 로그인이 필요하다 */
export async function finishCheckRound(deps: LearningDeps, input: { lessonId: string }): Promise<Result<LessonProgress>> {
  if (!deps.user) return err(LOGIN_REQUIRED);
  try {
    return ok(await deps.lessonProgress.finishCheckRound(input.lessonId));
  } catch (e) {
    return err(msg(e));
  }
}

/** 가장 최근에 읽은 레슨 (첫 화면 이어서 줄). 게스트·기록 없음은 null */
export async function latestLesson(deps: LearningDeps): Promise<LatestLesson | null> {
  if (!deps.user) return null;
  return deps.lessonProgress.latest(deps.user.id);
}

/** 과목의 내 레슨 진도 (로드맵 표시용). 게스트·기록 없음은 빈 배열 */
export async function listLessonProgress(deps: LearningDeps, subjectId: string): Promise<LessonProgress[]> {
  if (!deps.user) return [];
  return deps.lessonProgress.listBySubject(deps.user.id, subjectId);
}
