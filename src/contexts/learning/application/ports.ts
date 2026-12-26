import type { AuthUser } from "@/contexts/access";
import type { Result } from "@/shared/result";
import type {
  Attempt,
  LearningUnit,
  MarkKind,
  QuestionStat,
  QuizQuestion,
  QuizScope,
  QuizSession,
  RoundScore,
  SubjectActivity,
  UnfinishedSession,
  UnitAttemptCount,
  UnitProgressRow,
} from "../domain/types";
import type { ExamQuestionView } from "../domain/mock-exam";
import type { LatestLesson, LessonProgress } from "../domain/lesson-progress";
import type { HiddenItem, HiddenKind } from "../domain/hidden";
import type { PracticeOverview } from "../domain/practice-overview";

/** 새 풀이. 정오(is_correct)는 넣지 않는다 — 기록 함수가 선지의 정답 표시로 채점한다 (MA16) */
export type NewAttempt = { userId: string; questionId: string; selectedOrds: number[]; confused: boolean; elapsedSec: number | null };

export type AttemptRepo = {
  /**
   * 풀이 + 고른 선지를 한 호출(한 트랜잭션)로 기록하고 서버가 채점한다 (§7-5). 풀이 id 를 돌려준다.
   * 읽을 수 없는 문항·그 문항의 선지가 아닌 ord(MA4) 는 throw 하고 아무것도 남기지 않는다.
   * 세션·토큰 클라이언트 전용(사용자 = auth.uid). service role 클라이언트로는 기록하지 못한다(not_authenticated)
   */
  record(a: NewAttempt): Promise<string>;
  /** 자기 풀이에 한해 confused 만 바꾼다 (L1) */
  setConfused(attemptId: string, userId: string, confused: boolean): Promise<void>;
  /** 내 풀이 (내보내기용). created_at 순 */
  /** created_at 오름차순, 동률은 id 오름차순 (question_stats 의 created_at desc, id desc 와 같은 기준) */
  listForQuestions(userId: string, questionIds: string[]): Promise<Attempt[]>;
};

/** 레슨 진도. 쓰기는 DB 함수가 풀이 기록으로 검증·판정한다(클라이언트가 횟수·완료를 쓰지 못한다). 실패는 throw(메시지 = DB 오류 코드) */
export type LessonProgressRepo = {
  recordPage(lessonId: string, page: number, pageCount: number): Promise<LessonProgress>;
  finishCheckRound(lessonId: string): Promise<LessonProgress>;
  listBySubject(userId: string, subjectId: string): Promise<LessonProgress[]>;
  /** 내가 가장 최근에 진도를 기록한 레슨 (읽을 수 있는 과목만, RLS). 없으면 null */
  latest(userId: string): Promise<LatestLesson | null>;
};

export type SessionRow = { subjectId: string | null; title: string; questionIds: string[]; position: number; answers: Record<string, unknown>; finished: boolean; updatedAt: string };
export type SessionRepo = {
  get(id: string): Promise<QuizSession | null>;
  listUnfinished(subjectId: string, limit: number): Promise<UnfinishedSession[]>;
  insert(userId: string, row: SessionRow): Promise<string>;
  update(id: string, userId: string, row: SessionRow): Promise<void>;
  delete(id: string, userId: string): Promise<void>;
};

export type MarkRepo = {
  upsert(userId: string, questionIds: string[], kind: MarkKind, at: string): Promise<void>;
  remove(userId: string, questionIds: string[], kind: MarkKind): Promise<void>;
  /** 주어진 문항 중 kind 표시가 있는 문항 id */
  listMarked(userId: string, questionIds: string[], kind: MarkKind): Promise<string[]>;
};

export type NoteRow = { questionId: string; content: string; updatedAt: string };
export type NoteRepo = {
  upsert(userId: string, questionId: string, content: string, at: string): Promise<void>;
  remove(userId: string, questionId: string): Promise<void>;
  forQuestions(userId: string, questionIds: string[]): Promise<Map<string, string>>;
  /** 내 메모 전부, 최근 수정 순 */
  listAll(userId: string): Promise<NoteRow[]>;
};

/** 개인 숨기기 (learning.hidden_items, D-053). 본인 행만(RLS). 같은 항목을 다시 숨겨도 하나로 둔다 */
export type HiddenRepo = {
  list(userId: string): Promise<HiddenItem[]>;
  add(userId: string, kind: HiddenKind, targetId: string, at: string): Promise<void>;
  remove(userId: string, kind: HiddenKind, targetId: string): Promise<void>;
};

/** SQL 함수로 만든 읽기 모델 (learning.question_stats 등). RLS 가 적용된 클라이언트로 읽는다 */
export type StatsReadModel = {
  questionStats(subjectId: string): Promise<QuestionStat[]>;
  unsolvedQuestions(subjectId: string): Promise<{ id: string; unitId: string | null; setId: string | null; tags: string[] }[]>;
  unitProgress(subjectId: string): Promise<UnitProgressRow[]>;
  unitAttemptCounts(subjectId: string): Promise<UnitAttemptCount[]>;
  unitRoundScores(subjectId: string): Promise<RoundScore[]>;
  subjectActivity(): Promise<SubjectActivity[]>;
  /** 주어진 문항 중 내 풀이·표시·메모·모의고사 답안 중 하나라도 있는 문항 id (RLS 본인만). 읽기 전용 */
  recordedQuestionIds(questionIds: string[]): Promise<Set<string>>;
};

/**
 * 문제 풀기 과목 화면의 숫자를 한 번에 읽는 읽기 모델 (SQL learning.practice_overview).
 * 사용자는 DB 가 세션에서 정한다(auth.uid) — 그래서 사용자 조회를 기다리지 않고 바로 부를 수 있다. RLS 가 그대로 적용된다
 */
export type PracticeOverviewReadModel = {
  practiceOverview(subjectId: string): Promise<PracticeOverview>;
};

export type CatalogScope = Exclude<QuizScope, { kind: "ids" }>;

/** Catalog 공개 API 어댑터: 문항 본문·범위 해석·단원·과목. Learning 은 catalog 테이블을 직접 읽지 않는다 */
export type CatalogQuestions = {
  /** 선지 포함, ids 순서. 읽을 수 없는 문항은 빠진다 (L6) */
  questionsByIds(ids: string[]): Promise<QuizQuestion[]>;
  /** 응시용(ME1): questionsByIds 를 정답·해설·힌트·근거·단원 없는 모양으로 투영. ids 순서, 읽을 수 없는 문항은 빠진다 */
  examQuestionsByIds(ids: string[]): Promise<ExamQuestionView[]>;
  /** 범위의 문항 id (정렬 보장) */
  questionIds(scope: CatalogScope): Promise<string[]>;
  listUnits(subjectId: string): Promise<LearningUnit[]>;
  listSets(subjectId: string): Promise<Result<{ id: string; title: string; createdAt: string }[]>>;
  /** 세트 하나와 그 과목. 읽을 수 없거나 없으면 null */
  getSet(setId: string): Promise<{ id: string; title: string; subjectId: string } | null>;
  /** examOnly: 모의고사 전용 과목(일반 퀴즈 거부) */
  getSubject(id: string): Promise<{ id: string; name: string; examOnly: boolean } | null>;
  /** 묶음 하나의 과목. 읽을 수 없거나 없으면 null */
  getCollection(collectionId: string): Promise<{ id: string; subjectId: string } | null>;
};

/** 모의고사 응시 (learning.exam_sittings). 쓰기는 DB 함수(exam_start·exam_answer·exam_submit)로만 한다 */
export type ExamSittingRow = {
  id: string;
  userId: string;
  subjectId: string;
  title: string;
  paperKind: "fixed" | "drawn";
  paperRef: Record<string, unknown>;
  questionIds: string[];
  durationSec: number;
  startedAt: string;
  submittedAt: string | null;
  submitReason: "manual" | "timeout" | null;
  correctCount: number | null;
  total: number;
  createdAt: string;
};
/** 답안 한 행. selectedOrds = 고른 선지 ord 오름차순(learning.exam_answer_choices, 빈 목록 = 안 고름). isCorrect 는 제출 확정 때 DB 가 채운다(그 전엔 null) */
export type ExamAnswerRow = { questionId: string; selectedOrds: number[]; confused: boolean; answeredAt: string; isCorrect: boolean | null };
export type ExamStartRow = { subjectId: string; title: string; paperKind: ExamSittingRow["paperKind"]; paperRef: Record<string, unknown>; questionIds: string[]; durationSec: number };
/** DB 함수가 거부하면 그 메시지로 Error 를 던진다 */
export type ExamRepo = {
  /** rpc exam_start. 같은 시험지의 미제출 응시가 유예 안이면 그 id 를 돌려준다 */
  start(i: ExamStartRow): Promise<string>;
  /** 본인 응시만 (RLS) */
  get(id: string): Promise<ExamSittingRow | null>;
  /** 답안 선지를 끼워 읽는다(답안마다 따로 읽지 않는다, §7-6) */
  answers(id: string): Promise<ExamAnswerRow[]>;
  /** rpc exam_answer. 답안 + 답안 선지 전체를 한 번에 교체한다(빈 목록 = 선택 해제). confused 를 생략하면 기존 헷갈림 표시를 유지한다 */
  answer(i: { sittingId: string; questionId: string; selectedOrds: number[]; confused?: boolean }): Promise<void>;
  /** rpc exam_submit. 이미 제출됐으면 첫 결과를 그대로 돌려준다 (ME5) */
  submit(id: string, reason: "manual" | "timeout"): Promise<ExamSittingRow>;
  /** 최근 시작 순 */
  listBySubject(subjectId: string, limit: number): Promise<ExamSittingRow[]>;
  /** 같은 과목·시험지(paperRef)의 내 미제출 응시 중 가장 최근 것 */
  findOpen(subjectId: string, paperRef: Record<string, unknown>): Promise<ExamSittingRow | null>;
  /** 내 미제출 응시 중 이 문항이 시험지에 든 것 (본인만, RLS). 만료 여부는 use case 가 본다 */
  openContaining(questionId: string): Promise<ExamSittingRow[]>;
  /** A8: 같은 과목·시험지(paperRef)의 내 마지막 응시 시간 */
  lastDurationFor(subjectId: string, paperRef: Record<string, unknown>): Promise<number | null>;
};

export type Clock = { now(): string };
export type Rng = { seed(): number };

export type LearningDeps = {
  /** 토큰에서 읽은 로그인 사용자 (null = 게스트). 프로필을 기다리지 않는다 */
  user: AuthUser | null;
  /** 관리자 여부 (DB 프로필). 모의고사 전용 과목 검사처럼 관리자 판단이 필요한 곳에서만 기다린다 */
  isAdmin(): Promise<boolean>;
  attempts: AttemptRepo;
  sessions: SessionRepo;
  marks: MarkRepo;
  notes: NoteRepo;
  hidden: HiddenRepo;
  exams: ExamRepo;
  lessonProgress: LessonProgressRepo;
  stats: StatsReadModel;
  catalog: CatalogQuestions;
  clock: Clock;
  rng: Rng;
};
