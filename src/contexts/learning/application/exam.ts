import { err, ok, type Result } from "@/shared/result";
import { isExpired, isValidDurationSec, defaultDurationSec, remainingSec } from "../domain/mock-exam";
import type { ExamAnswerRow, ExamSittingRow, LearningDeps } from "./ports";

/**
 * 모의고사(MockExam) use case. 마감·제출 1회·채점은 DB 함수가 지키고, 여기서는 입력 검사·시험지 구성·지연 확정(ME6)만 한다.
 * 풀이 기록은 DB exam_finalize 가 같은 트랜잭션으로 남긴다(ME16).
 */

const LOGIN = "로그인이 필요합니다.";
const NOT_FOUND = "응시를 찾을 수 없습니다";
/** 잘못된 id(uuid 형식 오류)는 "없음" 으로 보인다 */
const msg = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return /invalid input syntax for type uuid/i.test(m) ? NOT_FOUND : m;
};
const timingOf = (s: ExamSittingRow) => ({ startedAt: s.startedAt, durationSec: s.durationSec });

export type StartExamInput = { subjectId: string; setId: string; durationSec: number };
export type ExamDefaultsInput = { subjectId: string; setId: string; questionCount: number };
export type ExamDefaults = { durationSec: number; open: ExamSittingRow | null };
export type SaveExamAnswerInput = { sittingId: string; questionId: string; selectedOrd: number | null; confused?: boolean };
export type ExamSittingView = { sitting: ExamSittingRow; answers: ExamAnswerRow[]; remainingSec: number; serverNow: string };

/** 고정형 시험지(세트)의 paperRef */
const fixedRef = (setId: string) => ({ setId });

/** 미제출이고 마감 + 유예가 지났으면 시간 초과로 확정한 행, 아니면 그대로 (ME6) */
async function settle(deps: LearningDeps, s: ExamSittingRow, now: string): Promise<ExamSittingRow> {
  return s.submittedAt === null && isExpired(timingOf(s), now) ? deps.exams.submit(s.id, "timeout") : s;
}

/** 시험지(세트)의 문항·제목은 catalog 에서 구한다. 클라이언트가 보내지 않는다 */
export async function startExam(deps: LearningDeps, input: StartExamInput): Promise<Result<{ sittingId: string }>> {
  if (!deps.user) return err(LOGIN);
  if (!isValidDurationSec(input.durationSec)) return err("시험 시간은 5~180분, 5분 단위로 고릅니다.");
  try {
    const set = (await deps.catalog.listSets(input.subjectId)).find((s) => s.id === input.setId);
    if (!set) return err("세트를 찾을 수 없습니다");
    const questionIds = await deps.catalog.questionIds({ kind: "set", setId: input.setId });
    if (!questionIds.length) return err("시험지에 문항이 없습니다");
    const sittingId = await deps.exams.start({ subjectId: input.subjectId, title: set.title, paperKind: "fixed", paperRef: fixedRef(input.setId), questionIds, durationSec: input.durationSec });
    return ok({ sittingId });
  } catch (e) {
    return err(msg(e));
  }
}

/** 시작 전 화면: 기본 시간(A8: 같은 시험지의 마지막 값, 없으면 문항당 75초)과 이어서 응시할 미제출 응시 */
export async function examDefaults(deps: LearningDeps, input: ExamDefaultsInput): Promise<Result<ExamDefaults>> {
  if (!deps.user) return err(LOGIN);
  try {
    const ref = fixedRef(input.setId);
    const found = await deps.exams.findOpen(input.subjectId, ref);
    const open = found && (await settle(deps, found, deps.clock.now())).submittedAt === null ? found : null;
    const last = await deps.exams.lastDurationFor(input.subjectId, ref);
    return ok({ durationSec: last ?? defaultDurationSec(input.questionCount), open });
  } catch (e) {
    return err(msg(e));
  }
}

/** 본인 응시만. RLS 가 이미 거르지만 포트 구현에 기대지 않고 한 번 더 본다 */
async function ownSitting(deps: LearningDeps, id: string): Promise<ExamSittingRow | null> {
  const s = await deps.exams.get(id);
  return s && deps.user && s.userId === deps.user.id ? s : null;
}

/** 응시 읽기. 마감 + 유예가 지난 미제출 응시는 여기서 시간 초과로 확정한다 (ME6) */
export async function getExamSitting(deps: LearningDeps, input: { id: string }): Promise<Result<ExamSittingView>> {
  if (!deps.user) return err(LOGIN);
  try {
    const found = await ownSitting(deps, input.id);
    if (!found) return err(NOT_FOUND);
    const now = deps.clock.now();
    const sitting = await settle(deps, found, now);
    const answers = await deps.exams.answers(sitting.id);
    return ok({ sitting, answers, remainingSec: sitting.submittedAt === null ? remainingSec(timingOf(sitting), now) : 0, serverNow: now });
  } catch (e) {
    return err(msg(e));
  }
}

/** 답안 저장(고르는 즉시). 선지 번호는 1 이상 정수 또는 null(선택 해제). 상한·마감·소유는 DB 가 검사한다 */
export async function saveExamAnswer(deps: LearningDeps, input: SaveExamAnswerInput): Promise<Result<void>> {
  if (!deps.user) return err(LOGIN);
  const ord = input.selectedOrd;
  if (ord !== null && !(Number.isInteger(ord) && ord >= 1)) return err("선지 번호가 올바르지 않습니다.");
  try {
    await deps.exams.answer({ sittingId: input.sittingId, questionId: input.questionId, selectedOrd: ord, ...(input.confused === undefined ? {} : { confused: input.confused }) });
    return ok(undefined);
  } catch (e) {
    return err(msg(e));
  }
}

/** 수동 제출. 이미 제출된 응시는 첫 결과를 그대로 돌려준다 (ME5) */
export async function submitExam(deps: LearningDeps, input: { sittingId: string }): Promise<Result<{ sitting: ExamSittingRow }>> {
  if (!deps.user) return err(LOGIN);
  try {
    const before = await ownSitting(deps, input.sittingId);
    if (!before) return err(NOT_FOUND);
    return ok({ sitting: await deps.exams.submit(before.id, "manual") });
  } catch (e) {
    return err(msg(e));
  }
}

/** 과목의 내 응시, 최근 순. limit 은 1~100. 만료된 미제출 행은 시간 초과로 확정해 돌려준다 (ME6) */
export async function listExamSittings(deps: LearningDeps, input: { subjectId: string; limit?: number }): Promise<Result<ExamSittingRow[]>> {
  if (!deps.user) return err(LOGIN);
  const limit = Math.min(100, Math.max(1, Math.floor(Number.isFinite(input.limit) ? (input.limit as number) : 20)));
  try {
    const now = deps.clock.now();
    const rows = await deps.exams.listBySubject(input.subjectId, limit);
    return ok(await Promise.all(rows.map((s) => settle(deps, s, now))));
  } catch (e) {
    return err(msg(e));
  }
}
