import { OTHER_USER_ATTEMPT } from "../domain/unsent-attempts";
import { err, ok, type Result } from "@/shared/result";
import { unitLabel } from "@/shared/labels";
import { savedBoxFilter } from "../domain/saved-box";
import { pickWeakMix } from "../domain/weak-mix";
import { clampElapsed, pickByOrder } from "../domain/quiz";
import { carriedConfusedIds, normalizeSessionAnswers } from "../domain/runner";
import type { LearningFilter, QuizCount, QuizOrder, QuizScope, QuizSession, SessionAnswer, UnfinishedSession } from "../domain/types";
import { hiddenUnitIdsFor } from "./hidden";
import type { LearningDeps } from "./ports";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type AssembleQuizInput = {
  scope: QuizScope;
  filter: LearningFilter;
  order: QuizOrder;
  count: QuizCount;
  /** 약점 섞어 풀기: 저장함에서 count 개 표본 (L5) */
  weakMix?: boolean;
  /** 난이도 하나로 거르기 */
  difficulty?: string | null;
  /** 풀이 횟수가 이 값 미만인 문항만 */
  under?: number | null;
};

/**
 * 이 퀴즈가 내가 숨긴 단원(하위 포함)의 문항을 빼는가 (D-053): 로그인 + 과목 전체·단원 범위 + 약점 섞기 아님 + 필터 all·unsolved.
 * 저장함·약점 필터(틀림·헷갈림·저장)는 기록이라 숨김과 무관하다. resolveQuizIds 와 화면 로더의 숨김 미리 읽기가 함께 쓴다
 */
export function hidesUnits(input: Pick<AssembleQuizInput, "scope" | "filter" | "weakMix">, loggedIn: boolean): boolean {
  const { scope, filter } = input;
  return loggedIn && (scope.kind === "subject" || scope.kind === "units") && !input.weakMix && (filter === "all" || filter === "unsolved");
}

/** 범위의 과목 id (필터·회수 제한에 집계가 필요할 때) */
function subjectOf(scope: QuizScope): string | null {
  return scope.kind === "subject" || scope.kind === "units" ? scope.subjectId : null;
}

export const EXAM_ONLY_ERROR = "이 과목은 모의고사로만 풉니다.";

/** 문항들의 과목 중 모의고사 전용이 하나라도 있으면 거부 문구, 아니면 null. 관리자는 통과(세트 미리보기) */
export async function examOnlyBlock(deps: LearningDeps, subjectIds: (string | null)[]): Promise<string | null> {
  if (await deps.isAdmin()) return null;
  const ids = [...new Set(subjectIds.filter((s): s is string => !!s))];
  const subjects = await Promise.all(ids.map((id) => deps.catalog.getSubject(id)));
  return subjects.some((s) => s?.examOnly) ? EXAM_ONLY_ERROR : null;
}

/** 범위가 가리키는 과목 id. set·collection 은 세트·묶음을 조회한다. 못 찾은 세트·묶음은 null */
async function scopeSubjectId(deps: LearningDeps, scope: Exclude<QuizScope, { kind: "ids" }>): Promise<string | null> {
  if (scope.kind === "subject" || scope.kind === "units") return scope.subjectId;
  if (scope.kind === "set") return (await deps.catalog.getSet(scope.setId))?.subjectId ?? null;
  return (await deps.catalog.getCollection(scope.collectionId))?.subjectId ?? null;
}

/**
 * 퀴즈 조립: 범위 → 필터 → (난이도·회수) → 순서/offset → count.
 * 돌려주는 ids 는 Catalog 가 RLS 로 거른 결과다 (L6). total 은 순서·개수 적용 전 문항 수.
 * 모의고사 전용 과목(examOnly)의 문항이 걸리는 범위는 거부한다 (ids 범위는 문항의 과목으로 판단). 관리자는 통과.
 */
export async function resolveQuizIds(deps: LearningDeps, input: AssembleQuizInput): Promise<Result<{ ids: string[]; total: number }>> {
  try {
    const { scope, filter } = input;
    if (scope.kind !== "ids" && !(await deps.isAdmin())) {
      const blocked = await examOnlyBlock(deps, [await scopeSubjectId(deps, scope)]);
      if (blocked) return err(blocked);
    }
    let ids: string[] = scope.kind === "ids" ? [...new Set(scope.ids)] : await deps.catalog.questionIds(scope);
    // 내가 숨긴 단원(하위 포함)의 문항은 과목 전체·단원 풀기에서 뺀다 (D-053, hidesUnits)
    if (hidesUnits(input, !!deps.user) && (scope.kind === "subject" || scope.kind === "units")) {
      const hiddenUnits = await hiddenUnitIdsFor(deps, scope.subjectId);
      if (hiddenUnits.length && ids.length) {
        const drop = new Set(await deps.catalog.questionIds({ kind: "units", subjectId: scope.subjectId, unitIds: hiddenUnits, includeCheck: true }));
        ids = ids.filter((id) => !drop.has(id));
      }
    }
    // ids 는 과목이 없고, 묶음은 다른 과목 문항이 섞일 수 있다 → 문항의 과목으로 한 번 더 판단
    if ((scope.kind === "ids" || scope.kind === "collection") && ids.length && !(await deps.isAdmin())) {
      const blocked = await examOnlyBlock(deps, (await deps.catalog.questionsByIds(ids)).map((q) => q.subject_id));
      if (blocked) return err(blocked);
    }
    const subjectId = subjectOf(scope);
    // 풀이 기록 필터·약점 섞어 풀기는 과목 단위 집계가 필요하다. 과목이 없는 범위(set/collection/ids)에서는 틀린 결과 대신 거부한다
    if ((filter !== "all" || input.weakMix) && !subjectId) return err("풀이 기록 필터는 과목·단원 범위에서만 쓸 수 있습니다.");
    const needStats = filter !== "all" || (input.under ?? 0) > 0;
    const stats = needStats && subjectId && deps.user ? await deps.stats.questionStats(subjectId) : [];
    const statById = new Map(stats.map((s) => [s.questionId, s]));

    if (filter !== "all") {
      if (!deps.user) return ok({ ids: [], total: 0 });
      if (filter === "unsolved") {
        const set = new Set(ids);
        ids = subjectId ? (await deps.stats.unsolvedQuestions(subjectId)).map((u) => u.id).filter((id) => set.has(id)) : ids.filter((id) => (statById.get(id)?.attemptCount ?? 0) === 0);
      } else {
        // 저장함 순서(많이 틀린 순)를 따른다
        const inScope = new Set(ids);
        ids = savedBoxFilter(stats, filter)
          .map((s) => s.questionId)
          .filter((id) => inScope.has(id));
      }
    }
    if (input.difficulty && ids.length) {
      const qs = await deps.catalog.questionsByIds(ids);
      const keep = new Set(qs.filter((q) => q.difficulty === input.difficulty).map((q) => q.id));
      ids = ids.filter((id) => keep.has(id));
    }
    if ((input.under ?? 0) > 0 && ids.length && subjectId) {
      const under = input.under!;
      ids = ids.filter((id) => (statById.get(id)?.attemptCount ?? 0) < under);
    }
    const total = ids.length;
    if (input.weakMix) {
      const n = input.count === "all" ? 20 : input.count;
      const seed = input.order.kind === "random" ? input.order.seed : deps.rng.seed();
      // D-007: 옛 동작 — 약한 영역의 안 푼 문항 60% + 저장함 40%, 모자라면 채움
      let unsolved = subjectId ? await deps.stats.unsolvedQuestions(subjectId) : [];
      // 난이도를 골랐으면 안 푼 문항 후보에도 같은 조건을 건다 (저장함 후보 ids 는 위에서 이미 걸렀다)
      if (input.difficulty && unsolved.length) {
        const qs = await deps.catalog.questionsByIds(unsolved.map((u) => u.id));
        const keep = new Set(qs.filter((q) => q.difficulty === input.difficulty).map((q) => q.id));
        unsolved = unsolved.filter((u) => keep.has(u.id));
      }
      return ok({ ids: pickWeakMix({ stats: [...statById.values()], unsolved, savedBoxIds: ids }, n, seed), total });
    }
    return ok({ ids: pickByOrder(ids, input.order, input.count), total });
  } catch (e) {
    return err(msg(e));
  }
}

export async function assembleQuiz(deps: LearningDeps, input: AssembleQuizInput): Promise<Result<string[]>> {
  const r = await resolveQuizIds(deps, input);
  return r.ok ? ok(r.data.ids) : r;
}

/** 범위 제목: 단원이면 "3강 - 기초" / "… 외 2개" */
export async function scopeTitle(deps: LearningDeps, scope: QuizScope, fallback: string): Promise<string> {
  if (scope.kind !== "units") return fallback;
  const units = await deps.catalog.listUnits(scope.subjectId);
  const picked = units.filter((u) => scope.unitIds.includes(u.id)).sort((a, b) => a.sort - b.sort || (a.no ?? 0) - (b.no ?? 0));
  if (!picked.length) return fallback;
  const first = unitLabel(picked[0].no, picked[0].title);
  return picked.length === 1 ? first : `${first} 외 ${picked.length - 1}개`;
}

/** 정오는 받지 않는다: 서버(learning.record_attempt)가 선지의 정답 표시로 채점한다 (MA16) */
export type RecordAttemptInput = {
  questionId: string;
  /** 고른 선지(원래 ord). 빈 목록 = 헷갈림만 누른 풀이 */
  selectedOrds: number[];
  confused: boolean;
  /** 이 문항에 쓴 시간(초). 0..3600 으로 자른다 */
  elapsedSec?: number | null;
  /** 기록을 만든 사용자 (화면이 다시 보낼 때). 지금 세션 사용자와 다르면 기록하지 않는다 */
  expectedUserId?: string;
};

export const BAD_SELECTION = "고른 선지가 올바르지 않습니다.";
const MAX_CHOICES = 10;

/** L2. 답을 고르면 풀이 + 고른 선지를 한 번에 기록한다(채점은 서버). 게스트는 저장하지 않고 null */
export async function recordAttempt(deps: LearningDeps, input: RecordAttemptInput): Promise<Result<string | null>> {
  if (!deps.user) return ok(null);
  if (input.expectedUserId !== undefined && input.expectedUserId !== deps.user.id) return err(OTHER_USER_ATTEMPT);
  const ords = Array.isArray(input.selectedOrds) ? [...new Set(input.selectedOrds)] : null;
  if (!ords || ords.length > MAX_CHOICES || !ords.every((o) => Number.isInteger(o) && o >= 1 && o <= MAX_CHOICES)) return err(BAD_SELECTION);
  try {
    const id = await deps.attempts.record({
      userId: deps.user.id,
      questionId: input.questionId,
      selectedOrds: ords.sort((a, b) => a - b),
      confused: input.confused,
      elapsedSec: clampElapsed(input.elapsedSec),
    });
    return ok(id);
  } catch (e) {
    return err(msg(e));
  }
}

/** L1. 풀이는 바꾸지 않는다 — 자기 풀이의 confused 토글만 예외 */
export async function toggleConfused(deps: LearningDeps, attemptId: string, confused: boolean): Promise<Result<void>> {
  if (!deps.user) return ok(undefined);
  try {
    await deps.attempts.setConfused(attemptId, deps.user.id, confused);
    return ok(undefined);
  } catch (e) {
    return err(msg(e));
  }
}

export type SaveProgressInput = {
  sessionId: string | null;
  subjectId: string | null;
  title: string;
  questionIds: string[];
  position: number;
  answers: Record<string, SessionAnswer>;
  finished: boolean;
};

/**
 * 진행 상태 저장. sessionId 가 없으면 새로 만들고 id 를 돌려준다. 게스트는 저장하지 않는다 (L2).
 * 답 문서는 읽을 때와 같은 규칙(normalizeSessionAnswers)으로 정규화해 저장한다 — SQL unit_progress 의 "답함" 판정과 TS isAnswered 가 같은 모양을 본다 (PR #155 검토 사소 5)
 */
export async function saveProgress(deps: LearningDeps, input: SaveProgressInput): Promise<Result<string | null>> {
  if (!deps.user) return ok(null);
  try {
    const row = {
      subjectId: input.subjectId,
      title: input.title,
      questionIds: input.questionIds,
      position: input.position,
      answers: normalizeSessionAnswers(input.answers),
      finished: input.finished,
      updatedAt: deps.clock.now(),
    };
    if (input.sessionId) {
      await deps.sessions.update(input.sessionId, deps.user.id, row);
      return ok(input.sessionId);
    }
    return ok(await deps.sessions.insert(deps.user.id, row));
  } catch (e) {
    return err(msg(e));
  }
}

/** 화면을 열 때 만드는 세션의 문항 수·제목 길이 상한 (퀴즈 문항 수에 따로 정한 상한이 없어 1000) */
export const MAX_SESSION_QUESTIONS = 1000;
export const MAX_SESSION_TITLE = 200;

export type StartSessionInput = {
  subjectId: string | null;
  title: string;
  questionIds: string[];
  position: number;
};

/**
 * 풀이 화면이 열릴 때 세션을 만든다 (주소 4/4: 주소가 곧바로 /quiz/<세션 uuid>). 답은 비어 있고 끝내지 않은 세션이다.
 * 답이 0개인 세션은 이어서 풀기 목록·진행에 나오지 않는다(SQL practice_overview 가 거른다). 게스트는 만들지 않고 null.
 * 화면의 마운트 효과(서버 액션, POST)만 부른다 — 페이지 읽기(GET)·미리 불러오기는 쓰지 않는다.
 */
export async function startSession(deps: LearningDeps, input: StartSessionInput): Promise<Result<string | null>> {
  if (!deps.user) return ok(null);
  if (input.questionIds.length === 0) return err("문항이 없습니다");
  // 화면을 열 때마다 부르는 쓰기라 크기를 묶는다. 넘으면 만들지 않고, 화면은 예전처럼 첫 저장 때 세션을 만든다
  if (input.questionIds.length > MAX_SESSION_QUESTIONS || input.title.length > MAX_SESSION_TITLE) return err("입력이 너무 큽니다");
  const position = Number.isInteger(input.position) ? Math.min(Math.max(0, input.position), input.questionIds.length - 1) : 0;
  try {
    const row = { subjectId: input.subjectId, title: input.title, questionIds: input.questionIds, position, answers: {}, finished: false, updatedAt: deps.clock.now() };
    return ok(await deps.sessions.insert(deps.user.id, row));
  } catch (e) {
    return err(msg(e));
  }
}

export async function deleteSession(deps: LearningDeps, sessionId: string): Promise<Result<void>> {
  if (!deps.user) return ok(undefined);
  try {
    await deps.sessions.delete(sessionId, deps.user.id);
    return ok(undefined);
  } catch (e) {
    return err(msg(e));
  }
}

/** L7. 끝내지 않은 내 퀴즈 (최근 10개). 답 0개 세션도 든다 — 화면의 이어서 풀기는 practice_overview(learning.session_has_answer 로 거름)를 쓴다. 새로 쓸 곳이 생기면 같은 정의로 거를 것 */
export async function listUnfinishedSessions(deps: LearningDeps, subjectId: string): Promise<UnfinishedSession[]> {
  if (!deps.user) return [];
  return deps.sessions.listUnfinished(subjectId, 10);
}

/** 이어서 풀기용 세션 (RLS 로 내 것만 보인다) */
export async function getSession(deps: LearningDeps, sessionId: string): Promise<QuizSession | null> {
  if (!deps.user) return null;
  return deps.sessions.get(sessionId);
}

/**
 * 새 퀴즈·이어서 풀기에서 헷갈림을 켠 채로 시작할 문항 (D-013).
 * 마지막 빼기 이후 헷갈림 표시가 있고(question_stats.confused_after) 가장 최근 풀이도 헷갈림인 문항. 게스트는 빈 목록.
 */
export async function confusedCarryIds(deps: LearningDeps, subjectId: string | null, questionIds: string[]): Promise<string[]> {
  if (!deps.user || !subjectId || questionIds.length === 0) return [];
  try {
    const inQuiz = new Set(questionIds);
    const stats = (await deps.stats.questionStats(subjectId)).filter((s) => s.confusedAfter && inQuiz.has(s.questionId));
    if (stats.length === 0) return [];
    const attempts = await deps.attempts.listForQuestions(
      deps.user.id,
      stats.map((s) => s.questionId),
    );
    return carriedConfusedIds(stats, attempts);
  } catch (e) {
    // 조회 실패는 화면을 깨뜨리지 않고 빈 목록 (헷갈림 미리 켜기만 빠짐). 원인은 로그로
    console.error("[learning] confusedCarryIds 실패:", e instanceof Error ? e.message : e);
    return [];
  }
}
