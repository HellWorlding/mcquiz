import "server-only";
import { cookies } from "next/headers";
import { difficultyLabel, unitPathLabel } from "@/shared/labels";
import { hashString } from "../domain/shuffle";
import { capForGuest, GUEST_TRIAL_COOKIE, GUEST_TRIAL_LIMIT, isTrialUsed, quizKeyOf } from "../domain/guest";
import type { ModeOverview, Subject } from "@/contexts/catalog";
import { continueLine, continueSubjects, recentSubjects, withLessonActivity, type ContinueLine } from "./continue-line";
import { parseQuizParams, type QuizSearchParams as DomainQuizSearchParams } from "../domain/quiz";
import { checkAttemptedCount, checkIdsOf, withCheckScope } from "./check-question";
import { questionNumbers as numberLabels } from "../domain/runner";
import type { LearningUnit, NoteItem, QuizQuestion, ResumeState, SavedBoxSummary, SubjectActivity, UnfinishedSession, UnitAttemptCounts, UnitProgressRow, UnitRoundScores } from "../domain/types";
import { pageLearningDeps, sessionCatalogApi } from "../infrastructure/session-deps";
import { confusedCarryIds, examOnlyBlock, getSession, hidesUnits, listUnfinishedSessions as listUnfinished, resolveQuizIds, scopeTitle, EXAM_ONLY_ERROR } from "../application/quiz";
import { savedBoxSummary as summary, savedIdsFor, visibleSavedIds } from "../application/saved-box";
import { listNotes, notesFor } from "../application/notes";
import { latestLesson, listLessonProgress } from "../application/lesson-progress";
import type { LessonProgress } from "../domain/lesson-progress";
import { examDefaults, getExamPaper, getExamResult, listExamSittings, type ExamDefaults, type ExamPaperView, type ExamResultView } from "../application/exam";
import type { ExamSittingRow, LearningDeps } from "../application/ports";
import { err, ok, type Result } from "@/shared/result";
import { hiddenSets, hiddenUnitIdsFor, listHidden } from "../application/hidden";
import { expandHiddenUnits, EMPTY_HIDDEN, type HiddenItem, type HiddenSets } from "../domain/hidden";
import { buildWorksheet, type Worksheet } from "../application/worksheet";
import { parseUnitIds, parseWorksheetMode, type QueryValue, type WorksheetMode } from "../domain/worksheet";
import { attemptCounts, rankSolvedSubjects, rankSubjects, subjectActivity as activity, unitAttemptCountMap, unitProgress as progress, unitRoundScoreMap } from "../application/stats";

/** 퀴즈 주소 + "개념 확인 포함" 거름망(check=1). 거름망은 화면 규칙이라 로더가 범위에 싣는다 */
export type QuizSearchParams = DomainQuizSearchParams & { check?: string };

export type ResolvedQuiz = {
  questions: QuizQuestion[];
  /** 게스트 체험: 오늘 이미 체험해 잠김 */
  guestLocked: boolean;
  /** 게스트면 체험 문항 수, 로그인은 null */
  guestLimit: number | null;
  /** 게스트 체험 쿠키에 쓰는 이 퀴즈의 키 */
  guestQuizKey: string;
  /** 퀴즈 주소 키 (모든 사용자, guestQuizKey 와 같은 값). 풀이 화면 탭 스냅샷 키에 쓴다 (D-021) */
  quizKey: string;
  /** 순서·개수 적용 전 문항 수 */
  total: number;
  /** 퀴즈를 만들 수 없는 이유(서버 문구, 예: 모의고사 전용 과목). 없으면 null */
  error: string | null;
  title: string;
  subjectId: string | null;
  /** 선지 셔플 seed (렌더 밖에서 만든다). 세션이 아니면 문항 뽑기·순서 seed 와 같고 풀이 화면이 주소에 붙인다 (D-026) */
  seed: number;
  /** 이어서 풀기일 때 저장된 진행 상태 */
  resume: ResumeState | null;
  /** 내 메모 (question_id → content) */
  notes: Record<string, string>;
  /** 이미 저장함에 직접 넣어 둔 문항 */
  savedIds: string[];
  /** unit_id → "3강 - 기초" 같은 단원 라벨 */
  unitLabels: Record<string, string>;
  /** 헷갈림을 켠 채로 시작할 문항 (다시 끄기 전까지 유지, D-013). 게스트는 빈 목록 */
  confusedIds: string[];
  /** question_id → 원래 문항 번호 "단원번호.문항번호" (예: 1.12) */
  questionNumbers: Record<string, string>;
};

const TITLE: Record<ReturnType<typeof parseQuizParams>["titleKind"], string> = {
  quiz: "퀴즈",
  retry: "다시 풀기",
  weakmix: "약점 섞어 풀기",
  wrong: "틀린 문제 다시 풀기",
  confused: "헷갈린 문제 다시 풀기",
  saved: "저장된 문제 풀기",
  set: "세트",
  collection: "묶음",
  units: "단원",
  subject: "전체",
};

/** 퀴즈 페이지: 주소 → 문항 목록 + 제목 + 이어서 풀기 + 메모·저장 상태 (옛 resolveQuiz + 페이지 조회) */
export async function loadQuiz(params: QuizSearchParams): Promise<ResolvedQuiz> {
  const deps = await pageLearningDeps();
  // 주소에 seed 가 있으면 그것으로 (다시 로드해도 같은 세트·순서, D-026). 없으면 새로 만들고 풀이 화면이 주소에 붙인다
  const p = withCheckScope(parseQuizParams(params, deps.rng.seed()), params.check);
  const seed = p.seed;
  const isGuest = !deps.user;
  const guestQuizKey = quizKeyOf(params as Record<string, string | string[] | undefined>);
  // 게스트는 하루 한 번만 체험 (쿠키 "날짜:퀴즈키"). 같은 퀴즈는 이어서, 다른 퀴즈를 새로 열면 잠김 카드
  if (isGuest && isTrialUsed((await cookies()).get(GUEST_TRIAL_COOKIE)?.value, new Date(deps.clock.now()), guestQuizKey)) {
    return { questions: [], total: 0, title: TITLE.quiz, subjectId: p.subjectId ?? null, seed, resume: null, notes: {}, savedIds: [], unitLabels: {}, confusedIds: [], questionNumbers: {}, guestLocked: true, guestLimit: GUEST_TRIAL_LIMIT, guestQuizKey, quizKey: guestQuizKey, error: null };
  }
  let questions: QuizQuestion[] = [];
  let total = 0;
  let title = TITLE.quiz;
  let resume: ResumeState | null = null;
  let resolvedSeed = seed;
  let error: string | null = null;

  // 서로 상관없는 읽기(과목·단원·통계·숨김)를 먼저 함께 보낸다. 결과는 요청 기억(pageLearningDeps)에 남아 아래 단계가 다시 읽지 않는다.
  // 미리 읽기·문항 조각·뒤의 묶음은 모두 요청당 실행기 하나를 지나므로 겹쳐도 같은 순간 DB 로 가는 Learning 읽기는 DB_CONCURRENCY 개 이하다
  if (p.subjectId) prefetchQuizReads(deps, p.subjectId, { hidden: !!p.scope && hidesUnits({ scope: p.scope, filter: p.filter, weakMix: p.weakMix }, !!deps.user) });
  const ses = p.sessionId ? await getSession(deps, p.sessionId) : null;
  if (ses) {
    if (!p.subjectId && ses.subjectId) prefetchQuizReads(deps, ses.subjectId, { hidden: false });
    questions = await deps.catalog.questionsByIds(ses.questionIds);
    total = questions.length;
    title = ses.title;
    resolvedSeed = hashString(ses.id) & 0xffff; // 같은 세션은 같은 선지 순서
    resume = { id: ses.id, position: Math.min(ses.position, Math.max(0, questions.length - 1)), answers: ses.answers ?? {} };
  } else if (p.scope) {
    const r = await resolveQuizIds(deps, { scope: p.scope, filter: p.filter, order: p.order, count: p.count, weakMix: p.weakMix, difficulty: p.difficulty, under: p.under });
    const ids = capForGuest(r.ok ? r.data.ids : [], !deps.user);
    total = r.ok ? r.data.total : 0;
    if (!r.ok) error = r.error === EXAM_ONLY_ERROR ? r.error : null; // 사용자에게 보일 거부 사유는 전용 과목뿐(DB 오류 원문 비노출)
    // 제목(단원 목록)과 문항 본문은 서로 상관없다 → 함께 읽는다
    [title, questions] = await Promise.all([scopeTitle(deps, p.scope, TITLE[p.titleKind]), deps.catalog.questionsByIds(ids)]);
    if (p.difficulty) title += ` · 난이도 ${difficultyLabel(p.difficulty) ?? p.difficulty}`;
    if (p.under) title += ` · ${p.under}회 미만`;
  }
  // 모의고사 전용 과목의 문항은 어떤 경로(ids·이어서 풀기 포함)로도 일반 퀴즈로 풀지 않는다 (관리자 제외)
  const blocked = questions.length ? await examOnlyBlock(deps, questions.map((q) => q.subject_id)) : null;
  if (blocked) {
    questions = [];
    total = 0;
    resume = null;
    error = blocked;
  }

  const ids = questions.map((q) => q.id);
  const subjectId = p.subjectId ?? questions[0]?.subject_id ?? null;
  const [notes, savedIds, units, confusedIds] = await Promise.all([
    notesFor(deps, ids),
    visibleSavedIds(deps, subjectId, ids), // 빼기 이후면 저장됨으로 보이지 않게 (D-013)
    subjectId ? deps.catalog.listUnits(subjectId) : Promise.resolve([] as LearningUnit[]),
    confusedCarryIds(deps, subjectId, ids),
  ]);
  const unitLabels: Record<string, string> = {};
  for (const q of questions) if (q.unit_id && !(q.unit_id in unitLabels)) unitLabels[q.unit_id] = unitPathLabel(units, q.unit_id) ?? "";
  const questionNumbers = numberLabels(questions, new Map(units.map((u) => [u.id, u.no])));
  return { questions, total, title, subjectId, seed: resolvedSeed, resume, notes: Object.fromEntries(notes), savedIds, unitLabels, confusedIds, questionNumbers, guestLocked: false, guestLimit: isGuest ? GUEST_TRIAL_LIMIT : null, guestQuizKey, quizKey: guestQuizKey, error };
}

/**
 * 풀이 화면이 뒤에서 차례로 읽을 것(단원·과목·통계·숨김, 최대 4개)을 미리 보낸다. 기다리지 않는다.
 * 동시 상한은 여기서가 아니라 pageLearningDeps 의 요청당 실행기가 지킨다: 미리 읽기와 문항 조각 읽기가 겹쳐도 합쳐서 DB_CONCURRENCY 개까지만 돌고 나머지는 줄을 선다.
 * 결과는 쓰지 않는다: 같은 요청의 기억(withReadMemo)에 남아 실제로 쓰는 단계가 기다리지 않고 받는다.
 * 실패는 여기서 삼킨다 — 기억은 실패를 남기지 않으므로 쓰는 단계가 다시 읽고 원래대로 처리한다.
 */
function prefetchQuizReads(deps: LearningDeps, subjectId: string, opts: { hidden: boolean }): void {
  const jobs: Promise<unknown>[] = [deps.catalog.listUnits(subjectId)];
  // 모의고사 전용 과목 검사 (관리자는 검사하지 않는다). 관리자 여부는 프로필이 와야 알 수 있어 그 뒤에 보낸다
  jobs.push(deps.isAdmin().then((admin) => (admin ? undefined : deps.catalog.getSubject(subjectId))));
  if (deps.user) {
    jobs.push(deps.stats.questionStats(subjectId)); // 저장 표시·헷갈림 이어 켜기·풀이 기록 필터
    if (opts.hidden) jobs.push(deps.hidden.list(deps.user.id));
  }
  for (const j of jobs) j.catch(() => {});
}

/** 활동 조회를 미리 보낸다. 실패는 정렬 단계(rankSubjects 등)가 다시 읽고 원래대로 처리한다 */
const prefetchActivity = (deps: LearningDeps) => (deps.user ? deps.stats.subjectActivity().then(() => undefined, () => undefined) : undefined);

/** 과목 목록을 최근 활동순(최근 풀이·저장·모의고사 응시 → 약점 많음 → 만든 순)으로. 홈·저장함·메모·AI 질문 페이지가 같이 쓴다 */
export async function listSubjectsByActivity(): Promise<Subject[]> {
  const [catalog, deps] = await Promise.all([sessionCatalogApi(), pageLearningDeps()]);
  // 과목 목록과 활동은 서로 상관없다 → 함께 읽는다(활동은 요청 기억에 남아 정렬 단계가 다시 읽지 않는다)
  const [list] = await Promise.all([catalog.listSubjects(), prefetchActivity(deps)]);
  const r = await rankSubjects(deps, list);
  return r.ok ? r.data : list; // 활동 조회가 실패해도 홈이 죽지 않게 만든 순 그대로
}

/** 저장함 과목 선택지: 최근 활동순 + 한 문제도 풀지 않은 과목 제외. 활동 조회가 실패하면 빼지 않고 만든 순 그대로(저장함이 비지 않게) */
export async function listSolvedSubjects(): Promise<Subject[]> {
  const [catalog, deps] = await Promise.all([sessionCatalogApi(), pageLearningDeps()]);
  // 과목 목록과 활동은 서로 상관없다 → 함께 읽는다(활동은 요청 기억에 남아 정렬 단계가 다시 읽지 않는다)
  const [list] = await Promise.all([catalog.listSubjects(), prefetchActivity(deps)]);
  const r = await rankSolvedSubjects(deps, list);
  return r.ok ? r.data : list;
}

/** 과목 안에서 아직 끝내지 않은 내 퀴즈 (이어서 풀기 목록) */
export async function listUnfinishedSessions(subjectId: string): Promise<UnfinishedSession[]> {
  return listUnfinished(await pageLearningDeps(), subjectId);
}

/** unit_id → 회독 k → { n, correct }. 비로그인은 빈 객체 */
export async function getUnitRoundScores(subjectId: string): Promise<UnitRoundScores> {
  return unitRoundScoreMap(await pageLearningDeps(), subjectId);
}

/** unit_id → 풀이 횟수 k → { n, correct } (옛 getUnitRounds) */
export async function getUnitAttemptCounts(subjectId: string): Promise<UnitAttemptCounts> {
  return unitAttemptCountMap(await pageLearningDeps(), subjectId);
}

/** 끝내지 않은 세션별·단원별 진행 */
export async function getUnitProgress(subjectId: string): Promise<UnitProgressRow[]> {
  return progress(await pageLearningDeps(), subjectId);
}

/** 저장함 화면 요약 (옛 getWeakSummary). 게스트는 null */
export async function savedBoxSummary(subjectId: string): Promise<SavedBoxSummary | null> {
  return summary(await pageLearningDeps(), subjectId);
}

export type SavedBoxData = {
  summary: SavedBoxSummary | null;
  questions: QuizQuestion[];
  units: LearningUnit[];
  roundScores: UnitRoundScores;
  /** 개념 확인 문항 id (배지·내보내기 거름망용) */
  checkIds: string[];
  /** 통계에 든 개념 확인 문항 수 (답을 고른 것) */
  checkAttempted: number;
  /** 모의고사 전용 과목의 세트(회차) 목록 (회차 묶기용). 그 밖의 과목이거나 못 읽으면 빈 목록(단원 묶기로 후퇴) */
  sets: { id: string; title: string; createdAt: string }[];
};

/** 저장함 페이지에 필요한 것 한 번에: 요약 + 목록 문항 본문 + 단원 + 회독 점수 + 개념 확인 문항 표시 */
export async function loadSavedBox(subjectId: string, opts: { examOnly?: boolean } = {}): Promise<Result<SavedBoxData>> {
  try {
    const deps = await pageLearningDeps();
    const [s, units, roundScores, stats, sets] = await Promise.all([
      summary(deps, subjectId, { bySet: !!opts.examOnly }),
      deps.catalog.listUnits(subjectId),
      unitRoundScoreMap(deps, subjectId),
      // 집계의 kind 로 배지를 단다 (저장함 항목은 모두 집계 행이 있다)
      deps.user ? deps.stats.questionStats(subjectId) : Promise.resolve([]),
      // 요약(bySet)이 읽은 세트 목록을 요청 기억에서 그대로 받는다(다시 읽지 않는다). 못 읽어도 저장함은 뜬다
      opts.examOnly ? deps.catalog.listSets(subjectId).then((r) => (r.ok ? r.data : []), () => []) : Promise.resolve([]),
    ]);
    const questions = s ? await deps.catalog.questionsByIds(s.items.map((i) => i.questionId)) : [];
    return ok({ summary: s, questions, units, roundScores, checkIds: checkIdsOf(stats), checkAttempted: checkAttemptedCount(stats), sets });
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
}

/** 주어진 문항 중 내가 직접 저장한 것 */
export async function getSavedIdsFor(questionIds: string[]): Promise<string[]> {
  return savedIdsFor(await pageLearningDeps(), questionIds);
}

/** 문항별 풀이 횟수 */
export async function getAttemptCounts(subjectId: string): Promise<Record<string, number>> {
  return attemptCounts(await pageLearningDeps(), subjectId);
}

/** 주어진 문항들의 내 메모 (question_id → content) */
export async function getNotesFor(questionIds: string[]): Promise<Record<string, string>> {
  return Object.fromEntries(await notesFor(await pageLearningDeps(), questionIds));
}

/** 내 메모 전체 (과목으로 거르기 가능) */
export async function listMyNotes(subjectId: string | null): Promise<NoteItem[]> {
  return listNotes(await pageLearningDeps(), subjectId);
}

/** 주어진 문항 중 개념 확인 문항 id (메모 화면 배지용, RLS 로 읽히는 것만) */
export async function checkIdsAmong(questionIds: string[]): Promise<string[]> {
  if (questionIds.length === 0) return [];
  try {
    const qs = await (await sessionCatalogApi()).questionsByIds(questionIds);
    return qs.filter((q) => q.kind === "check").map((q) => q.id);
  } catch (e) {
    console.error("[learning] checkIdsAmong 실패:", e instanceof Error ? e.message : e);
    return []; // 배지만 빠지고 메모 화면은 뜬다
  }
}

/** 과목별 내 활동 (시작 화면 정렬용) */
export async function subjectActivity(): Promise<SubjectActivity[]> {
  return activity(await pageLearningDeps());
}

export type ExamStartView = { subject: { id: string; name: string }; set: { id: string; title: string }; questionCount: number; defaults: ExamDefaults };

/** 모의고사 시작 전 화면: 세트(catalog 공개 API, RLS)와 그 과목, 문항 수, 기본 시간·이어서 응시할 응시 */
export async function loadExamStart(setId: string): Promise<Result<ExamStartView>> {
  const [deps, catalog] = await Promise.all([pageLearningDeps(), sessionCatalogApi()]);
  let found: { set: { id: string; title: string }; subject: { id: string; name: string; examOnly: boolean }; questionCount: number } | null;
  try {
    const set = await catalog.getSet(setId);
    const subject = set ? await catalog.getSubject(set.subjectId) : null;
    found = set && subject ? { set, subject, questionCount: (await deps.catalog.questionIds({ kind: "set", setId: set.id })).length } : null;
  } catch {
    return err("시험지를 불러오지 못했습니다");
  }
  if (!found) return err("세트를 찾을 수 없습니다");
  // D-052: 모의고사는 모의고사 전용 과목의 세트로만 시작한다 (일반 과목 세트는 입구가 없으므로 주소로 들어와도 막는다)
  if (!found.subject.examOnly) return err("세트를 찾을 수 없습니다");
  const { set, subject, questionCount } = found;
  const defaults = await examDefaults(deps, { subjectId: subject.id, setId: set.id, questionCount });
  if (!defaults.ok) return defaults;
  return ok({ subject: { id: subject.id, name: subject.name }, set: { id: set.id, title: set.title }, questionCount, defaults: defaults.data });
}

/** 응시 화면 (정답 없음, 미제출만. 제출됐으면 err EXAM_ALREADY_SUBMITTED) */
export async function loadExamPaper(id: string): Promise<Result<ExamPaperView>> {
  return getExamPaper(await pageLearningDeps(), { id });
}

/** 결과 화면 (제출된 응시만) */
export async function loadExamResult(id: string): Promise<Result<ExamResultView>> {
  return getExamResult(await pageLearningDeps(), { id });
}

/** 과목의 지난 모의고사 (최근 순) */
export async function loadExamHistory(subjectId: string): Promise<Result<ExamSittingRow[]>> {
  return listExamSittings(await pageLearningDeps(), { subjectId });
}

/**
 * 첫 화면 이어서 줄: 최근 활동한 과목(활동 조회 한 번) 중 홈 읽기 모델에 보이는 것만 limit 개.
 * 과목마다 끝내지 않은 퀴즈 1개·지난 응시 1개로 모드와 주소를 정한다. 게스트는 빈 목록, 조회 실패는 null (홈이 죽지 않게)
 */
export async function loadContinueLines(overviewIn: ModeOverview | null | Promise<ModeOverview | null>, limit = 3): Promise<ContinueLine[] | null> {
  const deps = await pageLearningDeps();
  if (!deps.user) return [];
  try {
    // 최근에 읽은 레슨 하나(조회 한 번)를 활동에 합친다. 실패해도 이어서 줄의 나머지는 그린다.
    // 읽기 모델(overview)이 아직 오는 중이면 활동·레슨 조회와 함께 기다린다. 읽기 모델이 없으면(실패) null
    const [acts, lesson, overview] = await Promise.all([activity(deps), latestLesson(deps).catch(() => null), overviewIn]);
    if (!overview) return null;
    const recent = recentSubjects(withLessonActivity(acts, lesson), continueSubjects(overview), limit);
    const lines = await Promise.all(
      recent.map(async ({ subject, lastAt }) => {
        const [sessions, sittings] = await Promise.all([
          // 가장 최근 미완료 퀴즈 하나만 쓴다 (본인 것만, RLS)
          subject.inPractice ? deps.sessions.listUnfinished(subject.id, 1) : Promise.resolve([]),
          subject.inExam ? listExamSittings(deps, { subjectId: subject.id, limit: 1 }) : Promise.resolve(ok([] as ExamSittingRow[])),
        ]);
        const sitting = sittings.ok ? (sittings.data[0] ?? null) : null;
        return continueLine({ subject, lastAt, session: sessions[0] ?? null, sitting, lesson: lesson?.subjectId === subject.id ? lesson : null });
      }),
    );
    return lines.filter((l): l is ContinueLine => l !== null);
  } catch (e) {
    console.error("[learning] loadContinueLines 실패:", e instanceof Error ? e.message : e);
    return null; // 실패는 "기록 없음" 과 구분해 화면이 이어서 칸을 숨긴다
  }
}

/** 레슨 개념 확인 문항 본문(선지 포함, ids 순서). 읽을 수 없는 문항은 빠진다 (RLS) */
export async function loadCheckQuestions(ids: string[]): Promise<QuizQuestion[]> {
  if (ids.length === 0) return [];
  return (await pageLearningDeps()).catalog.questionsByIds(ids);
}

/** 로드맵 지도용: 과목의 내 레슨 진도. 게스트·기록 없음은 빈 배열 */
export async function loadLessonProgress(subjectId: string): Promise<LessonProgress[]> {
  return listLessonProgress(await pageLearningDeps(), subjectId);
}

/** 문제지 인쇄 (D-052): 고른 단원(하위 포함, 비우면 과목 전체)의 일반 문항. 필요한 열만 읽고, 권한은 catalog 의 RLS */
export async function loadWorksheet(subjectId: string, unitIds: string[]): Promise<Result<Worksheet>> {
  const deps = await pageLearningDeps();
  // 내가 숨긴 단원은 인쇄에서도 뺀다 (D-053). 조회가 실패해도 인쇄는 된다
  const hiddenUnitIds = await hiddenUnitIdsFor(deps, subjectId).catch(() => []);
  return buildWorksheet(await sessionCatalogApi(), { subjectId, unitIds, hiddenUnitIds });
}

/** 내가 숨긴 대분류·과목·단원 id (D-053). 게스트·조회 실패는 빈 값 */
export async function loadHidden(): Promise<HiddenSets> {
  try {
    return await hiddenSets(await pageLearningDeps());
  } catch (e) {
    console.error("[learning] loadHidden 실패:", e instanceof Error ? e.message : e);
    return EMPTY_HIDDEN;
  }
}

/** 이 단원 목록에서 내가 숨긴 단원 id (하위 포함). 단원 목록은 호출한 쪽(catalog 로더)이 준다 */
export async function loadHiddenUnitIds(
  units: readonly { id: string; parentId: string | null }[] | Promise<readonly { id: string; parentId: string | null }[]>,
): Promise<Set<string>> {
  // 단원 목록이 아직 오는 중이면 숨김 조회와 함께 기다린다
  const [{ unitIds }, list] = await Promise.all([loadHidden(), units]);
  return expandHiddenUnits(list, unitIds);
}

/** 숨긴 항목 화면용 원본 목록 (최근 순). 실패는 null */
export async function loadHiddenItems(): Promise<HiddenItem[] | null> {
  const r = await listHidden(await pageLearningDeps());
  return r.ok ? r.data : null;
}

/** 문제지 주소(?units=…&mode=…) → 단원 id 목록·모드 */
export function parseWorksheetParams(sp: { units?: QueryValue; mode?: QueryValue }): { unitIds: string[]; mode: WorksheetMode } {
  return { unitIds: parseUnitIds(sp.units), mode: parseWorksheetMode(sp.mode) };
}
