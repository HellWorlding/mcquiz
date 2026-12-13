/** 레슨 진도·수료 (학습 모드 9/19). 수료 판정의 기준은 DB 함수(learning.finish_check_round·record_lesson_page)이고, 여기는 값 모양과 화면용 계산만 둔다 */

export type CompletionReason = "all_correct" | "repeat5" | "read";

export type LessonProgress = {
  lessonId: string;
  subjectId: string;
  lastPage: number;
  maxPage: number;
  pageCount: number;
  /** 인정된 개념 확인 바퀴 수 */
  checkRounds: number;
  completedAt: string | null;
  completedReason: CompletionReason | null;
};

/** 가장 최근에 읽은(진도를 기록한) 레슨 하나. 첫 화면 이어서 줄용 */
export type LatestLesson = { lessonId: string; subjectId: string; updatedAt: string };

/** 이 바퀴 수 이상 풀면 다 못 맞혀도 수료 (PRD 6절 규칙 2) */
export const CHECK_ROUNDS_TO_COMPLETE = 5;
/** 한 레슨의 쪽 수 상한 (DB check 와 같다) */
export const MAX_LESSON_PAGES = 500;

export const isCompleted = (p: LessonProgress | null | undefined): boolean => !!p?.completedAt;

/** 쪽 번호는 1부터. 전체 쪽 수는 1~MAX_LESSON_PAGES */
export function isValidPageRecord(page: number, pageCount: number): boolean {
  return (
    Number.isInteger(page) && Number.isInteger(pageCount) && pageCount >= 1 && pageCount <= MAX_LESSON_PAGES && page >= 1 && page <= pageCount
  );
}

/** 이어 읽을 쪽. 기록이 없으면 1, 레슨이 짧아졌으면(재반입) 마지막 쪽 */
export function resumePage(p: LessonProgress | null | undefined, pageCount: number): number {
  if (!p) return 1;
  return Math.min(Math.max(p.lastPage, 1), Math.max(pageCount, 1));
}

/** 로드맵 "수료 n/N": 주어진 레슨 id 중 수료한 수 */
export function completedCount(lessonIds: string[], progress: LessonProgress[]): { done: number; total: number } {
  const done = new Set(progress.filter(isCompleted).map((p) => p.lessonId));
  const ids = new Set(lessonIds);
  return { done: [...ids].filter((id) => done.has(id)).length, total: ids.size };
}

/** 개념 확인에서 몇 바퀴 더 풀면 수료인지 (이미 수료했으면 0) */
export function roundsLeft(p: LessonProgress | null | undefined): number {
  if (isCompleted(p)) return 0;
  return Math.max(CHECK_ROUNDS_TO_COMPLETE - (p?.checkRounds ?? 0), 0);
}
