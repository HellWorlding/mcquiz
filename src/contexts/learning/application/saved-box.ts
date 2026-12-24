import { err, ok, type Result } from "@/shared/result";
import { emptyStat, savedBoxFilter, summarizeSavedBox } from "../domain/saved-box";
import type { LearningFilter, QuestionStat, QuizQuestion, SavedBoxSummary } from "../domain/types";
import type { LearningDeps } from "./ports";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const LOGIN = "로그인이 필요합니다.";
const uniq = (ids: string[], max: number) => [...new Set(ids)].slice(0, max);

/** 직접 저장 / 저장 취소. 저장하면 SQL 집계에서 빼기(dismissed)보다 나중이라 다시 저장함에 든다 (L4) */
export async function markSaved(deps: LearningDeps, questionId: string, on: boolean): Promise<Result<void>> {
  if (!deps.user) return err(LOGIN);
  try {
    if (on) await deps.marks.upsert(deps.user.id, [questionId], "saved", deps.clock.now());
    else await deps.marks.remove(deps.user.id, [questionId], "saved");
    return ok(undefined);
  } catch (e) {
    return err(msg(e));
  }
}

/** 저장함에서 빼기 (기록은 유지). 이후에 다시 틀리거나 저장하면 다시 들어온다 */
export async function dismiss(deps: LearningDeps, questionIds: string[]): Promise<Result<number>> {
  if (!deps.user) return err(LOGIN);
  const ids = uniq(questionIds, 500);
  if (ids.length === 0) return ok(0);
  try {
    await deps.marks.upsert(deps.user.id, ids, "dismissed", deps.clock.now());
    return ok(ids.length);
  } catch (e) {
    return err(msg(e));
  }
}

/** 방금 뺀 문항 되돌리기 (dismissed 표시 삭제) */
export async function undismiss(deps: LearningDeps, questionIds: string[]): Promise<Result<number>> {
  if (!deps.user) return err(LOGIN);
  const ids = uniq(questionIds, 500);
  if (ids.length === 0) return ok(0);
  try {
    await deps.marks.remove(deps.user.id, ids, "dismissed");
    return ok(ids.length);
  } catch (e) {
    return err(msg(e));
  }
}

/** 주어진 문항 중 내가 직접 저장한 것 (풀이 화면 저장 버튼 초기 상태) */
/** 퀴즈를 열 때 보이는 "저장됨": 저장 표시가 빼기보다 나중인 문항만 (question_stats.saved). 게스트·과목 없음이면 빈 목록 */
export async function visibleSavedIds(deps: LearningDeps, subjectId: string | null, questionIds: string[]): Promise<string[]> {
  if (!deps.user || !subjectId || questionIds.length === 0) return [];
  try {
    const ids = new Set(questionIds);
    const stats = await deps.stats.questionStats(subjectId);
    return stats.filter((s) => s.saved && ids.has(s.questionId)).map((s) => s.questionId);
  } catch (e) {
    // 조회 실패는 화면을 깨뜨리지 않고 빈 목록 (저장 배지만 빠짐). 원인은 로그로
    console.error("[learning] visibleSavedIds 실패:", e instanceof Error ? e.message : e);
    return [];
  }
}

export async function savedIdsFor(deps: LearningDeps, questionIds: string[]): Promise<string[]> {
  if (!deps.user || questionIds.length === 0) return [];
  return deps.marks.listMarked(deps.user.id, questionIds, "saved");
}

export type SavedBoxOptions = {
  /** 이 단원(하위 포함)만 */
  unitId?: string | null;
  /** 개념 확인 문항 기록도 담는가 (기본 true, D-054. false 로 끄면 어느 필터에서도 뺀다) */
  includeCheck?: boolean;
};

/**
 * 저장함 문항 id (필터 적용, 많이 틀린 순). all/unsolved 는 과목 전체 색인이 필요하므로 Catalog 에서 받는다.
 * 본문 없이 id 만 돌려주므로 호출자가 쪽을 나눈 뒤 savedBoxQuestions 로 본문을 받는다.
 */
export async function savedBoxIds(deps: LearningDeps, subjectId: string, filter: LearningFilter, opts: SavedBoxOptions = {}): Promise<Result<{ ids: string[]; statById: Map<string, QuestionStat> }>> {
  try {
    return ok(await loadSavedBoxIds(deps, subjectId, filter, opts));
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
}

async function loadSavedBoxIds(deps: LearningDeps, subjectId: string, filter: LearningFilter, opts: SavedBoxOptions): Promise<{ ids: string[]; statById: Map<string, QuestionStat> }> {
  const statById = new Map<string, QuestionStat>();
  if (!deps.user) return { ids: [], statById };
  const stats = await deps.stats.questionStats(subjectId);
  for (const s of stats) statById.set(s.questionId, s);
  // 저장함은 개념 확인 문항도 담는다 → 단원으로 좁힐 때도 빠지지 않게 includeCheck 로 범위를 읽는다
  const scope = opts.unitId ? new Set(await deps.catalog.questionIds({ kind: "units", subjectId, unitIds: [opts.unitId], includeCheck: true })) : null;
  const inScope = (id: string) => !scope || scope.has(id);
  let ids: string[];
  if (filter === "all") {
    // 전체 = 보통 문항 전부 + 개념 확인 문항(기본 포함, D-054 — includeCheck=false 면 보통 문항만)
    const includeCheck = opts.includeCheck !== false;
    const normal = await deps.catalog.questionIds(opts.unitId ? { kind: "units", subjectId, unitIds: [opts.unitId], includeCheck } : { kind: "subject", subjectId, includeCheck });
    const seen = new Set(normal);
    ids = [...normal, ...stats.filter((s) => s.kind === "check" && inScope(s.questionId) && !seen.has(s.questionId)).map((s) => s.questionId)];
    ids.sort((a, b) => (statById.get(b)?.wrongCount ?? 0) - (statById.get(a)?.wrongCount ?? 0));
  } else if (filter === "unsolved") {
    ids = (await deps.stats.unsolvedQuestions(subjectId)).map((u) => u.id).filter(inScope);
  } else {
    ids = savedBoxFilter(stats, filter)
      .map((s) => s.questionId)
      .filter(inScope);
  }
  if (opts.includeCheck === false) ids = ids.filter((id) => statById.get(id)?.kind !== "check");
  return { ids, statById };
}

export type SavedBoxRow = { question: QuizQuestion; stat: QuestionStat; note: string | null };

/** 저장함 목록 (본문 + 집계 + 메모). 많이 틀린 순 */
export async function savedBox(deps: LearningDeps, subjectId: string, filter: LearningFilter, opts: SavedBoxOptions = {}): Promise<Result<SavedBoxRow[]>> {
  if (!deps.user) return ok([]);
  const r = await savedBoxIds(deps, subjectId, filter, opts);
  if (!r.ok) return r;
  try {
    return ok(await savedBoxQuestions(deps, r.data.ids, r.data.statById));
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
}

/** id 목록 → 저장함 행 (ids 순서) */
export async function savedBoxQuestions(deps: LearningDeps, ids: string[], statById: Map<string, QuestionStat>): Promise<SavedBoxRow[]> {
  if (!deps.user || ids.length === 0) return [];
  const [questions, notes] = await Promise.all([deps.catalog.questionsByIds(ids), deps.notes.forQuestions(deps.user.id, ids)]);
  return questions.map((q) => ({
    question: q,
    stat: statById.get(q.id) ?? emptyStat(q.id, { unitId: q.unit_id, setId: q.set_id, tags: q.tags, topic: q.topic, difficulty: q.difficulty, trapTypes: q.trap_types }),
    note: notes.get(q.id) ?? null,
  }));
}

/** 저장함 화면 요약 (옛 getWeakSummary). 게스트는 null */
export async function savedBoxSummary(deps: LearningDeps, subjectId: string, opts: { bySet?: boolean } = {}): Promise<SavedBoxSummary | null> {
  if (!deps.user) return null;
  // 세트 목록 조회 실패는 저장함 전체를 막지 않는다: 세트 없이(세트별 표·회차 묶기 없이, 단원 묶기로) 요약한다
  const loadSets = async () => {
    try {
      const r = await deps.catalog.listSets(subjectId);
      if (r.ok) return r.data;
      console.error(`[savedBoxSummary] 세트 목록 조회 실패(과목 ${subjectId}) — 단원 묶기로 후퇴`, r.error);
    } catch (e) {
      console.error(`[savedBoxSummary] 세트 목록 조회 실패(과목 ${subjectId}) — 단원 묶기로 후퇴`, e);
    }
    // err Result·예외 모두 여기로 흘러 세트 없이(단원 묶기) 요약한다
    return [];
  };
  const [stats, units, sets] = await Promise.all([deps.stats.questionStats(subjectId), deps.catalog.listUnits(subjectId), loadSets()]);
  return summarizeSavedBox(stats, units, sets, opts);
}
