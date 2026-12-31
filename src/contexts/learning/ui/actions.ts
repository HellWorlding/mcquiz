"use server";
import type { Result } from "@/shared/result";
import { BAD_INPUT_MESSAGE } from "./action-errors";
import type { Collection } from "@/contexts/catalog";
import { sessionCatalogApi, sessionLearningDeps } from "../infrastructure/session-deps";
import { deleteSession, recordAttempt, saveProgress, startSession, toggleConfused, type RecordAttemptInput, type SaveProgressInput, type StartSessionInput } from "../application/quiz";
import { dismiss, markSaved, undismiss } from "../application/saved-box";
import { saveNote } from "../application/notes";
import { exportSavedBox, type SavedExportResult } from "../application/export";
import { finishCheckRound, recordLessonPage } from "../application/lesson-progress";
import type { LessonProgress } from "../domain/lesson-progress";
import { hideItem, unhideItem, type HiddenInput } from "../application/hidden";
import { saveExamAnswer, startExamForSet, submitExam, type SaveExamAnswerInput, type SubmitExamOutput } from "../application/exam";

/** 답을 고르면 풀이 + 고른 선지를 기록한다(채점은 서버). 게스트는 저장하지 않고 null. 클라이언트 값이라 모양부터 본다 */
export async function recordAttemptAction(input: RecordAttemptInput): Promise<Result<string | null>> {
  const elapsedOk = input?.elapsedSec === undefined || input.elapsedSec === null || typeof input.elapsedSec === "number";
  const expectedOk = input?.expectedUserId === undefined || str(input.expectedUserId);
  if (!str(input?.questionId) || !Array.isArray(input.selectedOrds) || typeof input.confused !== "boolean" || !elapsedOk || !expectedOk) return BAD_INPUT;
  return recordAttempt(await sessionLearningDeps(), { questionId: input.questionId, selectedOrds: input.selectedOrds, confused: input.confused, elapsedSec: input.elapsedSec, expectedUserId: input.expectedUserId });
}

export async function setConfusedAction(attemptId: string, confused: boolean): Promise<Result<void>> {
  return toggleConfused(await sessionLearningDeps(), attemptId, confused);
}

/** 퀴즈 진행 상태 저장. sessionId 가 없으면 새로 만들고 id 를 돌려준다 */
export async function saveProgressAction(input: SaveProgressInput): Promise<Result<string | null>> {
  return saveProgress(await sessionLearningDeps(), input);
}

/** 풀이 화면이 열릴 때 세션을 만든다 (주소 4/4: 주소가 곧바로 /quiz/<세션>). 게스트는 null. 마운트 효과만 부른다(POST) */
export async function startSessionAction(input: StartSessionInput): Promise<Result<string | null>> {
  const ids = input?.questionIds;
  if (!Array.isArray(ids) || !ids.every(str) || typeof input.title !== "string" || typeof input.position !== "number" || !(input.subjectId === null || str(input.subjectId))) return BAD_INPUT;
  return startSession(await sessionLearningDeps(), { subjectId: input.subjectId, title: input.title, questionIds: ids, position: input.position });
}

export async function deleteSessionAction(sessionId: string): Promise<Result<void>> {
  return deleteSession(await sessionLearningDeps(), sessionId);
}

/** 저장함에서 빼기 (한 개) */
export async function dismissQuestionAction(questionId: string): Promise<Result<void>> {
  const r = await dismiss(await sessionLearningDeps(), [questionId]);
  return r.ok ? { ok: true, data: undefined } : r;
}

/** 저장함에서 여러 개 한 번에 빼기 */
export async function dismissQuestionsAction(questionIds: string[]): Promise<Result<number>> {
  return dismiss(await sessionLearningDeps(), questionIds);
}

/** 방금 뺀 문항 되돌리기 */
export async function undismissQuestionsAction(questionIds: string[]): Promise<Result<number>> {
  return undismiss(await sessionLearningDeps(), questionIds);
}

/** 문항 직접 저장 / 저장 취소 */
export async function saveQuestionAction(questionId: string, saved: boolean): Promise<Result<void>> {
  return markSaved(await sessionLearningDeps(), questionId, saved);
}

/** 저장함 내보내기: JSON·Markdown 문자열 */
export async function exportSavedAction(subjectId: string, questionIds: string[], filterLabel: string | null): Promise<Result<SavedExportResult>> {
  return exportSavedBox(await sessionLearningDeps(), { subjectId, questionIds, filterLabel });
}

/** 문항 메모 저장. 비우면 삭제 */
export async function saveNoteAction(questionId: string, content: string): Promise<Result<"saved" | "deleted" | "guest">> {
  return saveNote(await sessionLearningDeps(), questionId, content);
}

// ---- 모의고사. 응답에 정답·해설을 싣지 않는다 (ME1). 입력은 클라이언트 값이라 모양부터 본다 ----

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 100;
const BAD_INPUT = { ok: false, error: BAD_INPUT_MESSAGE } as const;

/** 응시 시작. 과목은 서버가 세트에서 구한다 (클라이언트가 보낸 과목을 믿지 않는다) */
export async function startExamAction(input: { setId: string; durationSec: number }): Promise<Result<{ sittingId: string }>> {
  if (!str(input?.setId) || typeof input.durationSec !== "number") return BAD_INPUT;
  return startExamForSet(await sessionLearningDeps(), { setId: input.setId, durationSec: input.durationSec });
}

/** 답안 저장 (고르는 즉시). 고른 선지 전부를 보낸다 — 빈 목록은 선택 해제 */
export async function saveExamAnswerAction(input: SaveExamAnswerInput): Promise<Result<void>> {
  if (!str(input?.sittingId) || !str(input.questionId) || !Array.isArray(input.selectedOrds) || !(input.confused === undefined || typeof input.confused === "boolean")) return BAD_INPUT;
  return saveExamAnswer(await sessionLearningDeps(), { sittingId: input.sittingId, questionId: input.questionId, selectedOrds: input.selectedOrds, confused: input.confused });
}

/** 제출. 응답은 응시 행(요약)과 이미 제출돼 있었는지뿐 — 문항별 정답은 결과 화면 로더가 준다 */
export async function submitExamAction(input: { sittingId: string }): Promise<Result<SubmitExamOutput>> {
  if (!str(input?.sittingId)) return BAD_INPUT;
  return submitExam(await sessionLearningDeps(), { sittingId: input.sittingId });
}

// ---- 풀이·저장함 화면이 부르는 Catalog 묶음(Collection) 액션. Catalog 공개 API 를 세션으로 감싼 것 ----

export async function listMyCollectionsAction(subjectId: string): Promise<Collection[]> {
  const r = await (await sessionCatalogApi()).myCollections(subjectId);
  return r.ok ? r.data : [];
}
export async function createCollectionAction(input: { subjectId: string; parentId: string | null; title: string; scope: "shared" | "private" }): Promise<Result<Collection>> {
  return (await sessionCatalogApi()).createCollection(input);
}
export async function deleteCollectionAction(id: string): Promise<Result<void>> {
  return (await sessionCatalogApi()).deleteCollection(id);
}
export async function addToCollectionAction(collectionId: string, questionIds: string[]): Promise<Result<number>> {
  return (await sessionCatalogApi()).addToCollection(collectionId, questionIds);
}

// ---- 레슨 진도·개념 확인 (학습 모드 15/19). 수료는 DB 함수가 판정한 결과만 돌려준다 ----

/** 읽은 쪽 기록. pageCount 는 서버가 lessonPageCount 로 센 값을 화면이 넘긴다 (DB 가 범위를 다시 검사) */
export async function recordLessonPageAction(input: { lessonId: string; page: number; pageCount: number }): Promise<Result<LessonProgress | null>> {
  if (!str(input?.lessonId) || typeof input.page !== "number" || typeof input.pageCount !== "number") return BAD_INPUT;
  return recordLessonPage(await sessionLearningDeps(), input);
}

/** 개념 확인 한 바퀴를 마쳤다고 알린다 */
export async function finishCheckRoundAction(input: { lessonId: string }): Promise<Result<LessonProgress>> {
  if (!str(input?.lessonId)) return BAD_INPUT;
  return finishCheckRound(await sessionLearningDeps(), input);
}

/** 숨기기 (D-053). 내 화면에서만 사라지고 기록·저장함은 그대로 */
export async function hideItemAction(input: HiddenInput): Promise<Result<void>> {
  return hideItem(await sessionLearningDeps(), { kind: input?.kind, targetId: input?.targetId });
}

/** 다시 보이기 */
export async function unhideItemAction(input: HiddenInput): Promise<Result<void>> {
  return unhideItem(await sessionLearningDeps(), { kind: input?.kind, targetId: input?.targetId });
}
