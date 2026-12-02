import { err, ok, type Result } from "@/shared/result";
import { isExpired, isValidDurationSec, defaultDurationSec, remainingSec } from "../domain/mock-exam";
import type { ExamAnswerRow, ExamSittingRow, LearningDeps } from "./ports";

/**
 * 모의고사(MockExam) use case. 마감·제출 1회·채점은 DB 함수가 지키고, 여기서는 입력 검사·지연 확정(ME6)·풀이 기록 반영(ME16)만 한다.
 * 문항 id 목록(시험지)은 호출자가 catalog 로 구해 넘긴다.
 */

const LOGIN = "로그인이 필요합니다.";
const NOT_FOUND = "응시를 찾을 수 없습니다";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const timingOf = (s: ExamSittingRow) => ({ startedAt: s.startedAt, durationSec: s.durationSec });

export type StartExamInput = { subjectId: string; setId: string; title: string; questionIds: string[]; durationSec: number };
export type ExamDefaultsInput = { subjectId: string; setId: string; questionCount: number };
export type SaveExamAnswerInput = { sittingId: string; questionId: string; selectedOrd: number | null; confused?: boolean };
export type ExamSittingView = { sitting: ExamSittingRow; answers: ExamAnswerRow[]; remainingSec: number; serverNow: string };

/** 고정형 시험지(세트)의 paperRef */
const fixedRef = (setId: string) => ({ setId });

export async function startExam(deps: LearningDeps, input: StartExamInput): Promise<Result<{ sittingId: string }>> {
  if (!deps.user) return err(LOGIN);
  if (!isValidDurationSec(input.durationSec)) return err("시험 시간은 5~180분, 5분 단위로 고릅니다.");
  try {
    const sittingId = await deps.exams.start({
      subjectId: input.subjectId,
      title: input.title,
      paperKind: "fixed",
      paperRef: fixedRef(input.setId),
      questionIds: input.questionIds,
      durationSec: input.durationSec,
    });
    return ok({ sittingId });
  } catch (e) {
    return err(msg(e));
  }
}

/** A8: 같은 시험지의 내 마지막 응시 시간, 없으면 문항당 75초 규칙 */
export async function examDefaults(deps: LearningDeps, input: ExamDefaultsInput): Promise<Result<{ durationSec: number }>> {
  if (!deps.user) return err(LOGIN);
  try {
    const last = await deps.exams.lastDurationFor(input.subjectId, fixedRef(input.setId));
    return ok({ durationSec: last ?? defaultDurationSec(input.questionCount) });
  } catch (e) {
    return err(msg(e));
  }
}

/** 본인 응시만. RLS 가 이미 거르지만 포트 구현에 기대지 않고 한 번 더 본다 */
async function ownSitting(deps: LearningDeps, id: string): Promise<ExamSittingRow | null> {
  const s = await deps.exams.get(id);
  return s && deps.user && s.userId === deps.user.id ? s : null;
}

/**
 * 풀이 기록(ME16·D-031 Q2), 멱등. 제출된 응시의 시험지 문항에 제출 시각 이후 풀이가 하나라도 있으면 이미 기록한 것으로 보고 건너뛴다.
 * 없으면 문항마다 attempts 1건 — 안 푼 문항도 오답으로 남겨 저장함에 들어가게 한다.
 * 그래서 기록이 실패해도 다음 읽기에서 다시 시도되고, exam_start 안에서 DB 가 확정한 응시도 나중에 읽힐 때 기록된다.
 * 알려진 한계: 동시에 두 요청이 이 검사를 통과하면 두 번 기록될 수 있고, 일부만 들어간 뒤 실패하면 나머지는 채우지 않는다.
 */
async function ensureAttemptsRecorded(deps: LearningDeps, sitting: ExamSittingRow, answers: ExamAnswerRow[]): Promise<void> {
  if (!deps.user || sitting.submittedAt === null) return;
  const userId = deps.user.id;
  const since = Date.parse(sitting.submittedAt);
  const prior = await deps.attempts.listForQuestions(userId, sitting.questionIds);
  if (prior.some((a) => Date.parse(a.createdAt) >= since)) return;
  const byQ = new Map(answers.map((a) => [a.questionId, a]));
  await Promise.all(
    sitting.questionIds.map((questionId) => {
      const a = byQ.get(questionId);
      const answered = a !== undefined && a.selectedOrd !== null;
      return deps.attempts.add({
        userId,
        questionId,
        selectedOrd: answered ? a.selectedOrd : null,
        isCorrect: answered ? a.isCorrect === true : false,
        confused: a?.confused ?? false,
        elapsedSec: null,
      });
    }),
  );
}

/** 기록 실패는 응답을 막지 않는다 — 제출은 이미 끝났고 다음 getExamSitting 에서 다시 시도한다 */
const tryRecord = (deps: LearningDeps, sitting: ExamSittingRow, answers: ExamAnswerRow[]) => ensureAttemptsRecorded(deps, sitting, answers).catch(() => undefined);

/** 응시 읽기. 마감 + 유예가 지난 미제출 응시는 여기서 시간 초과로 확정한다 (ME6) */
export async function getExamSitting(deps: LearningDeps, input: { id: string }): Promise<Result<ExamSittingView>> {
  if (!deps.user) return err(LOGIN);
  try {
    let sitting = await ownSitting(deps, input.id);
    if (!sitting) return err(NOT_FOUND);
    const now = deps.clock.now();
    if (sitting.submittedAt === null && isExpired(timingOf(sitting), now)) sitting = await deps.exams.submit(sitting.id, "timeout");
    const answers = await deps.exams.answers(sitting.id);
    await tryRecord(deps, sitting, answers);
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

/** 수동 제출. 이미 제출된 응시는 첫 결과를 그대로 돌려주고 기록을 다시 남기지 않는다 (ME5·ME16) */
export async function submitExam(deps: LearningDeps, input: { sittingId: string }): Promise<Result<{ sitting: ExamSittingRow }>> {
  if (!deps.user) return err(LOGIN);
  try {
    const before = await ownSitting(deps, input.sittingId);
    if (!before) return err(NOT_FOUND);
    const sitting = await deps.exams.submit(before.id, "manual");
    await tryRecord(deps, sitting, await deps.exams.answers(sitting.id));
    return ok({ sitting });
  } catch (e) {
    return err(msg(e));
  }
}

/** 과목의 내 응시, 최근 순. limit 은 1~100 */
export async function listExamSittings(deps: LearningDeps, input: { subjectId: string; limit?: number }): Promise<Result<ExamSittingRow[]>> {
  if (!deps.user) return err(LOGIN);
  const limit = Math.min(100, Math.max(1, Math.floor(Number.isFinite(input.limit) ? (input.limit as number) : 20)));
  try {
    return ok(await deps.exams.listBySubject(input.subjectId, limit));
  } catch (e) {
    return err(msg(e));
  }
}
