// learning 컨텍스트 공개 API. 다른 컨텍스트와 src/app, scripts 는 이 파일만 import 한다.
export type {
  QuizScope,
  LearningFilter,
  QuizOrder,
  QuizCount,
  SessionAnswer,
  QuizSession,
  UnfinishedSession,
  ResumeState,
  Attempt,
  MarkKind,
  QuestionStat,
  RoundScore,
  UnitAttemptCount,
  UnitProgressRow,
  SubjectActivity,
  UnitRoundScores,
  UnitAttemptCounts,
  QuizChoice,
  QuizQuestion,
  LearningUnit,
  SavedItem,
  GroupStat,
  SavedBoxSummary,
  NoteItem,
} from "./domain/types";
export { LEARNING_FILTERS, isLearningFilter } from "./domain/types";
export { parseQuizParams, pickByOrder, type QuizSearchParams, type ParsedQuizParams } from "./domain/quiz";
export { roundScores, toUnitRoundScores, toUnitAttemptCounts } from "./domain/round-scores";
export { savedBoxFilter, savedBoxItems, matchesFilter, summarizeSavedBox, emptyStat } from "./domain/saved-box";
export { pickWeakMix } from "./domain/weak-mix";
export { shuffled, hashString, mulberry32 } from "./domain/shuffle";
export {
  buildSavedExport,
  exportFileBase,
  unitPathOf,
  buildRecord,
  recordFromStat,
  exportQuestionJson,
  SAVED_EXPORT_FORMAT,
  SAVED_EXPORT_VERSION,
  type ExportQuestion,
  type ExportRecord,
  type ExportRow,
  type ExportUnit,
  type SavedExportInput,
  type DocQuestion,
  type QuestionDocWriter,
  docQuestionOf,
  recordLine,
} from "./domain/export";
export { buildLearningSummary, type LearningSummaryInput } from "./domain/summary";

export type { LearningDeps, LessonProgressRepo, AttemptRepo, SessionRepo, MarkRepo, NoteRepo, StatsReadModel, CatalogQuestions, CatalogScope, Clock, Rng, ExamRepo, ExamSittingRow, ExamAnswerRow } from "./application/ports";
export type { LearningApi } from "./application/api";
export { learningApiFrom } from "./application/api";
export { assembleQuiz, resolveQuizIds, scopeTitle, recordAttempt, toggleConfused, saveProgress, deleteSession, listUnfinishedSessions, getSession, type AssembleQuizInput, type RecordAttemptInput, type SaveProgressInput } from "./application/quiz";
export { markSaved, dismiss, undismiss, savedIdsFor, savedBox, savedBoxIds, savedBoxQuestions, savedBoxSummary, type SavedBoxRow, type SavedBoxOptions } from "./application/saved-box";
export { saveNote, notesFor, listNotes } from "./application/notes";
export { questionStats, attemptCounts, unitRoundScores, unitRoundScoreMap, unitAttemptCounts, unitAttemptCountMap, unitProgress, subjectActivity, rankSubjects, rankSolvedSubjects } from "./application/stats";
export { exportSavedBox, learningSummary, questionDocWriter, type ExportSavedBoxInput, type SavedExportResult } from "./application/export";
export {
  startExam,
  startExamForSet,
  examDefaults,
  getExamSitting,
  getExamPaper,
  getExamResult,
  saveExamAnswer,
  submitExam,
  listExamSittings,
  questionInOpenExam,
  EXAM_ALREADY_SUBMITTED,
  EXAM_NOT_SUBMITTED,
  type StartExamInput,
  type StartExamForSetInput,
  type ExamDefaults,
  type ExamDefaultsInput,
  type SaveExamAnswerInput,
  type SubmitExamOutput,
  type ExamSittingView,
  type ExamPaperItem,
  type ExamPaperView,
  type ExamPaperSitting,
  type ExamResultItem,
  type ExamResultView,
} from "./application/exam";
export { examQuestionView, type ExamQuestionView, type ExamScore, type ExamSummary, type ExamQuestionStatus } from "./domain/mock-exam";

// 풀이 기록 있음 여부 읽기 (사용자 생성 8/40)
export { hasRecords } from "./application/records";

// 레슨 진도·수료 (학습 모드 9/19)
export { recordLessonPage, finishCheckRound, listLessonProgress, LESSON_NOT_FOUND, INVALID_PAGE, NO_CHECK_QUESTIONS, LOGIN_REQUIRED } from "./application/lesson-progress";
export {
  CHECK_ROUNDS_TO_COMPLETE,
  MAX_LESSON_PAGES,
  isCompleted,
  isValidPageRecord,
  resumePage,
  completedCount,
  roundsLeft,
  type LessonProgress,
  type CompletionReason,
} from "./domain/lesson-progress";
// 레슨 개념 확인 풀이 계산 (학습 모드 15/19)
export { wrongIds, checkScore, isFullRound, progressErrorKey, completionKey, type CheckAnswer } from "./domain/lesson-check";
export { pruneTree, withoutHiddenSections, expandHiddenUnits, HIDDEN_KINDS, isHiddenKind, type HiddenKind, type HiddenItem, type HiddenSets } from "./domain/hidden";
