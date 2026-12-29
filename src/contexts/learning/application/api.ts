import { ok, type Result } from "@/shared/result";
import type { LearningFilter, NoteItem, QuestionStat, QuizSession, RoundScore, SavedBoxSummary, SubjectActivity, UnfinishedSession, UnitAttemptCount, UnitProgressRow } from "../domain/types";
import type { ExamSittingRow, LearningDeps } from "./ports";
import { assembleQuiz, deleteSession, getSession, listUnfinishedSessions, recordAttempt, saveProgress, toggleConfused, type AssembleQuizInput, type RecordAttemptInput, type SaveProgressInput } from "./quiz";
import { dismiss, markSaved, savedBox, savedBoxIds, savedBoxSummary, savedIdsFor, undismiss, type SavedBoxOptions, type SavedBoxRow } from "./saved-box";
import { listNotes, notesFor, saveNote } from "./notes";
import { questionStats, subjectActivity, unitAttemptCounts, unitProgress, unitRoundScores } from "./stats";
import { questionInOpenExam, examDefaults, getExamPaper, getExamResult, getExamSitting, listExamSittings, saveExamAnswer, startExam, startExamForSet, submitExam, type ExamDefaults, type ExamDefaultsInput, type ExamPaperView, type ExamResultView, type ExamSittingView, type SaveExamAnswerInput, type StartExamForSetInput, type StartExamInput, type SubmitExamOutput } from "./exam";
import { finishCheckRound, listLessonProgress, recordLessonPage } from "./lesson-progress";
import type { LessonProgress } from "../domain/lesson-progress";
import { hasRecords } from "./records";
import { exportSavedBox, learningSummary, type ExportSavedBoxInput, type SavedExportResult } from "./export";

/** Learning 공개 API (PRD-04 §4). 다른 컨텍스트와 MCP 는 이 객체만 쓴다 */
export type LearningApi = {
  assembleQuiz(input: AssembleQuizInput): Promise<Result<string[]>>;
  recordAttempt(input: RecordAttemptInput): Promise<Result<string | null>>;
  toggleConfused(attemptId: string, confused: boolean): Promise<Result<void>>;
  saveProgress(input: SaveProgressInput): Promise<Result<string | null>>;
  deleteSession(id: string): Promise<Result<void>>;
  listUnfinishedSessions(subjectId: string): Promise<UnfinishedSession[]>;
  getSession(id: string): Promise<QuizSession | null>;
  markSaved(questionId: string, on: boolean): Promise<Result<void>>;
  dismiss(ids: string[]): Promise<Result<number>>;
  undismiss(ids: string[]): Promise<Result<number>>;
  savedIdsFor(questionIds: string[]): Promise<string[]>;
  saveNote(questionId: string, content: string): Promise<Result<"saved" | "deleted" | "guest">>;
  notesFor(questionIds: string[]): Promise<Map<string, string>>;
  listNotes(subjectId: string | null): Promise<NoteItem[]>;
  questionStats(subjectId: string): Promise<QuestionStat[]>;
  unitRoundScores(subjectId: string): Promise<RoundScore[]>;
  unitAttemptCounts(subjectId: string): Promise<UnitAttemptCount[]>;
  unitProgress(subjectId: string): Promise<UnitProgressRow[]>;
  subjectActivity(): Promise<SubjectActivity[]>;
  savedBox(subjectId: string, filter: LearningFilter, opts?: SavedBoxOptions): Promise<Result<SavedBoxRow[]>>;
  /** 본문 없이 id 만 (쪽 나누기용). 많이 틀린 순 */
  savedBoxIds(subjectId: string, filter: LearningFilter, opts?: SavedBoxOptions): Promise<Result<string[]>>;
  savedBoxSummary(subjectId: string): Promise<SavedBoxSummary | null>;
  exportSavedBox(input: ExportSavedBoxInput): Promise<Result<SavedExportResult>>;
  learningSummary(subjectId: string, unitId?: string | null, top?: number, includeCheck?: boolean): Promise<Result<string>>;
  startExam(input: StartExamInput): Promise<Result<{ sittingId: string }>>;
  startExamForSet(input: StartExamForSetInput): Promise<Result<{ sittingId: string }>>;
  examDefaults(input: ExamDefaultsInput): Promise<Result<ExamDefaults>>;
  getExamSitting(input: { id: string }): Promise<Result<ExamSittingView>>;
  /** 응시 화면용 (정답 없음, 미제출만) */
  getExamPaper(input: { id: string }): Promise<Result<ExamPaperView>>;
  /** 결과 화면용 (제출된 응시만) */
  getExamResult(input: { id: string }): Promise<Result<ExamResultView>>;
  saveExamAnswer(input: SaveExamAnswerInput): Promise<Result<void>>;
  submitExam(input: { sittingId: string }): Promise<Result<SubmitExamOutput>>;
  listExamSittings(input: { subjectId: string; limit?: number }): Promise<Result<ExamSittingRow[]>>;
  /** 이 문항이 내 진행 중(미제출·마감 전) 모의고사 응시에 들어 있나. 챗봇이 정답 공개를 끄는 데 쓴다 */
  questionInOpenExam(questionId: string): Promise<Result<boolean>>;
  /** 문항 id → 내 풀이·표시·메모·모의고사 답안이 있는지. 읽기 전용 (재생성이 기록 있는 문항을 건드리지 않게 하는 판단용) */
  hasRecords(questionIds: string[]): Promise<Result<Record<string, boolean>>>;
  /** 읽은 쪽 기록. 확인 문항 없는 레슨은 마지막 쪽에서 수료. 게스트는 ok(null) */
  recordLessonPage(input: { lessonId: string; page: number; pageCount: number }): Promise<Result<LessonProgress | null>>;
  /** 개념 확인 한 바퀴 마침 알림 → 바퀴 수·수료를 DB 가 판정해 돌려준다 */
  finishCheckRound(input: { lessonId: string }): Promise<Result<LessonProgress>>;
  /** 과목의 내 레슨 진도 (로드맵용) */
  listLessonProgress(subjectId: string): Promise<LessonProgress[]>;
};

export function learningApiFrom(deps: LearningDeps): LearningApi {
  return {
    assembleQuiz: (input) => assembleQuiz(deps, input),
    recordAttempt: (input) => recordAttempt(deps, input),
    toggleConfused: (id, c) => toggleConfused(deps, id, c),
    saveProgress: (input) => saveProgress(deps, input),
    deleteSession: (id) => deleteSession(deps, id),
    listUnfinishedSessions: (s) => listUnfinishedSessions(deps, s),
    getSession: (id) => getSession(deps, id),
    markSaved: (q, on) => markSaved(deps, q, on),
    dismiss: (ids) => dismiss(deps, ids),
    undismiss: (ids) => undismiss(deps, ids),
    savedIdsFor: (ids) => savedIdsFor(deps, ids),
    saveNote: (q, c) => saveNote(deps, q, c),
    notesFor: (ids) => notesFor(deps, ids),
    listNotes: (s) => listNotes(deps, s),
    questionStats: (s) => questionStats(deps, s),
    unitRoundScores: (s) => unitRoundScores(deps, s),
    unitAttemptCounts: (s) => unitAttemptCounts(deps, s),
    unitProgress: (s) => unitProgress(deps, s),
    subjectActivity: () => subjectActivity(deps),
    savedBox: (s, f, o) => savedBox(deps, s, f, o),
    savedBoxIds: async (s, f, o) => {
      const r = await savedBoxIds(deps, s, f, o);
      return r.ok ? ok(r.data.ids) : r;
    },
    savedBoxSummary: (s) => savedBoxSummary(deps, s),
    exportSavedBox: (input) => exportSavedBox(deps, input),
    learningSummary: (s, u, top, ic) => learningSummary(deps, s, u ?? null, top, ic),
    startExam: (input) => startExam(deps, input),
    startExamForSet: (input) => startExamForSet(deps, input),
    examDefaults: (input) => examDefaults(deps, input),
    getExamSitting: (input) => getExamSitting(deps, input),
    getExamPaper: (input) => getExamPaper(deps, input),
    getExamResult: (input) => getExamResult(deps, input),
    saveExamAnswer: (input) => saveExamAnswer(deps, input),
    submitExam: (input) => submitExam(deps, input),
    listExamSittings: (input) => listExamSittings(deps, input),
    questionInOpenExam: (questionId) => questionInOpenExam(deps, { questionId }),
    hasRecords: (ids) => hasRecords(deps, ids),
    recordLessonPage: (input) => recordLessonPage(deps, input),
    finishCheckRound: (input) => finishCheckRound(deps, input),
    listLessonProgress: (s) => listLessonProgress(deps, s),
  };
}
