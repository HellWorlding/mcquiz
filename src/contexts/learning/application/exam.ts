import { err, ok, type Result } from "@/shared/result";
import { isExpired, isValidDurationSec, defaultDurationSec, remainingSec, gradeStored, ratioScore, resultGroups, type ExamQuestionStatus, type ExamQuestionView, type ExamScore, type ExamSummary } from "../domain/mock-exam";
import type { QuizQuestion } from "../domain/types";
import type { ExamAnswerRow, ExamSittingRow, LearningDeps } from "./ports";
import { savedBoxIds } from "./saved-box";

/**
 * 모의고사(MockExam) use case. 마감·제출 1회·채점은 DB 함수가 지키고, 여기서는 입력 검사·시험지 구성·지연 확정(ME6)만 한다.
 * 풀이 기록은 DB exam_finalize 가 같은 트랜잭션으로 남긴다(ME16).
 */

const LOGIN = "로그인이 필요합니다.";
const NOT_FOUND = "응시를 찾을 수 없습니다";
/** 제출된 응시에 접근했을 때: 응시 화면(getExamPaper)·답안 저장(saveExamAnswer). 화면은 이 문구로 결과 화면·이미 제출 안내로 보낸다 */
export const EXAM_ALREADY_SUBMITTED = "이미 제출된 응시입니다";
/** DB exam_answer 가 제출된 응시에 던지는 문장 → EXAM_ALREADY_SUBMITTED 로 바꿔 화면이 구분하게 한다 */
const DB_ALREADY_SUBMITTED = /이미 제출한 응시/;
export const EXAM_NOT_SUBMITTED = "아직 제출하지 않은 응시입니다";
/** 잘못된 id(uuid 형식 오류)는 "없음" 으로 보인다 */
const msg = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return /invalid input syntax for type uuid/i.test(m) ? NOT_FOUND : m;
};
const timingOf = (s: ExamSittingRow) => ({ startedAt: s.startedAt, durationSec: s.durationSec });
/** 선지 수 상한(캡틴 지시 2026-12-25: 2~10개). DB exam_answer 의 1~10 검사와 같은 값 */
const MAX_CHOICES = 10;

export type StartExamInput = { subjectId: string; setId: string; durationSec: number };
export type StartExamForSetInput = { setId: string; durationSec: number };
export type ExamDefaultsInput = { subjectId: string; setId: string; questionCount: number };
export type ExamDefaults = { durationSec: number; open: ExamSittingRow | null };
/** selectedOrds = 고른 선지 ord 전부(빈 목록 = 선택 해제). 고를 수 있는 개수 상한(정답 수)은 화면이 정한다 — 서버는 막지 않는다 */
export type SaveExamAnswerInput = { sittingId: string; questionId: string; selectedOrds: number[]; confused?: boolean };
export type ExamSittingView = { sitting: ExamSittingRow; answers: ExamAnswerRow[]; remainingSec: number; serverNow: string };
/** alreadySubmitted = 이 호출 전에 이미 제출돼 있었다(다른 탭·기기·시간 초과 확정). sitting 은 그때의 첫 결과 (ME5) */
export type SubmitExamOutput = { sitting: ExamSittingRow; alreadySubmitted: boolean };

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
    const LOAD_FAIL = "세트를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
    let setsR: Awaited<ReturnType<typeof deps.catalog.listSets>>;
    try {
      setsR = await deps.catalog.listSets(input.subjectId);
    } catch {
      return err(LOAD_FAIL); // 포트가 reject 해도 같은 문구
    }
    if (!setsR.ok) return err(LOAD_FAIL);
    const set = setsR.data.find((s) => s.id === input.setId);
    if (!set) return err("세트를 찾을 수 없습니다");
    const questionIds = await deps.catalog.questionIds({ kind: "set", setId: input.setId });
    if (!questionIds.length) return err("시험지에 문항이 없습니다");
    const sittingId = await deps.exams.start({ subjectId: input.subjectId, title: set.title, paperKind: "fixed", paperRef: fixedRef(input.setId), questionIds, durationSec: input.durationSec });
    return ok({ sittingId });
  } catch (e) {
    return err(msg(e));
  }
}

/** 세트 id 만으로 시작(화면이 부르는 입구). 과목은 catalog 세트에서 구한다 — 클라이언트가 보내지 않는다 */
export async function startExamForSet(deps: LearningDeps, input: StartExamForSetInput): Promise<Result<{ sittingId: string }>> {
  try {
    const set = await deps.catalog.getSet(input.setId);
    if (!set) return err("세트를 찾을 수 없습니다");
    return startExam(deps, { subjectId: set.subjectId, setId: set.id, durationSec: input.durationSec });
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

/** 답안 저장(고르는 즉시). 고른 선지는 1~10 정수 목록(중복은 한 번, 빈 목록 = 선택 해제). 그 문항의 선지인지·마감·소유는 DB 가 검사한다 */
export async function saveExamAnswer(deps: LearningDeps, input: SaveExamAnswerInput): Promise<Result<void>> {
  if (!deps.user) return err(LOGIN);
  const ords = Array.isArray(input.selectedOrds) ? [...new Set(input.selectedOrds)] : null;
  if (!ords || !ords.every((o) => Number.isInteger(o) && o >= 1 && o <= MAX_CHOICES)) return err("선지 번호가 올바르지 않습니다.");
  try {
    await deps.exams.answer({ sittingId: input.sittingId, questionId: input.questionId, selectedOrds: ords.sort((a, b) => a - b), ...(input.confused === undefined ? {} : { confused: input.confused }) });
    return ok(undefined);
  } catch (e) {
    const m = msg(e);
    return err(DB_ALREADY_SUBMITTED.test(m) ? EXAM_ALREADY_SUBMITTED : m);
  }
}

/** 수동 제출. 이미 제출된 응시는 다시 채점하지 않고 첫 결과를 그대로 돌려준다 (ME5) — alreadySubmitted 로 알린다 */
export async function submitExam(deps: LearningDeps, input: { sittingId: string }): Promise<Result<SubmitExamOutput>> {
  if (!deps.user) return err(LOGIN);
  try {
    const before = await ownSitting(deps, input.sittingId);
    if (!before) return err(NOT_FOUND);
    return ok({ sitting: await deps.exams.submit(before.id, "manual"), alreadySubmitted: before.submittedAt !== null });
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

/**
 * 이 문항이 내 진행 중 응시에 들어 있나 (D-049: 응시 중에는 챗봇이 정답을 말하지 않는다).
 * 진행 중 = 미제출이고 마감 + 유예 전. 마감이 지난 미제출 응시는 답을 더 고칠 수 없으므로 진행 중으로 보지 않는다(여기서 확정하지도 않는다 — 읽기 전용).
 * 비로그인은 응시가 없으므로 false
 */
export async function questionInOpenExam(deps: LearningDeps, input: { questionId: string }): Promise<Result<boolean>> {
  if (!deps.user) return ok(false);
  const userId = deps.user.id;
  try {
    const now = deps.clock.now();
    const open = await deps.exams.openContaining(input.questionId);
    // RLS 가 본인 응시만 주지만 포트 구현에 기대지 않고 한 번 더 본다
    return ok(open.some((s) => s.userId === userId && s.submittedAt === null && s.questionIds.includes(input.questionId) && !isExpired(timingOf(s), now)));
  } catch (e) {
    return err(msg(e));
  }
}

/** 시험지 번호(1부터, sitting.questionIds 순서). 삭제·읽을 수 없게 된 문항은 question null — 번호는 그대로 (ME9) */
export type ExamPaperItem = { number: number; question: ExamQuestionView | null };
/** 응시 화면 응답: 필요한 필드만 골라 새 객체 (채점 열 isCorrect·correctCount·total 없음) */
export type ExamPaperView = { sitting: ExamPaperSitting; answers: Pick<ExamAnswerRow, "questionId" | "selectedOrds" | "confused">[]; remainingSec: number; serverNow: string; questions: ExamPaperItem[] };
export type ExamPaperSitting = Pick<ExamSittingRow, "id" | "subjectId" | "title" | "questionIds" | "durationSec" | "startedAt" | "submittedAt">;

/** 응시 화면용 읽기 (ME1: 정답·해설·힌트·근거·단원 없음). 미제출 응시만 — 제출됐거나 읽는 순간 시간 초과로 확정되면 err */
export async function getExamPaper(deps: LearningDeps, input: { id: string }): Promise<Result<ExamPaperView>> {
  const r = await getExamSitting(deps, input);
  if (!r.ok) return r;
  if (r.data.sitting.submittedAt !== null) return err(EXAM_ALREADY_SUBMITTED);
  try {
    const { sitting: s, answers, remainingSec, serverNow } = r.data;
    const byId = new Map((await deps.catalog.examQuestionsByIds(s.questionIds)).map((q) => [q.id, q]));
    const sitting: ExamPaperSitting = { id: s.id, subjectId: s.subjectId, title: s.title, questionIds: s.questionIds, durationSec: s.durationSec, startedAt: s.startedAt, submittedAt: s.submittedAt };
    const picked = answers.map((a) => ({ questionId: a.questionId, selectedOrds: a.selectedOrds, confused: a.confused }));
    return ok({ sitting, answers: picked, remainingSec, serverNow, questions: s.questionIds.map((id, i) => ({ number: i + 1, question: byId.get(id) ?? null })) });
  } catch (e) {
    return err(msg(e));
  }
}

export type ExamResultItem = { number: number; question: QuizQuestion; answer: { selectedOrds: number[]; confused: boolean; isCorrect: boolean }; status: ExamQuestionStatus };
export type ExamResultView = {
  sitting: ExamSittingRow;
  score: ExamScore;
  summary: ExamSummary;
  /** 위 묶음: 틀림·안 푼·헷갈림·저장함에 있는 것 / 아래 묶음: 나머지 맞은 문항. 둘 다 시험지 순서 (D-031) */
  review: ExamResultItem[];
  rest: ExamResultItem[];
  /** 삭제·읽을 수 없게 되어 문항 목록에서 뺀 시험지 번호 (머리 점수는 DB 확정값 그대로) */
  missingNumbers: number[];
  submitReason: ExamSittingRow["submitReason"];
  /** 제출 시각 − 시작 시각 (초) */
  elapsedSec: number;
};

/**
 * 결과 화면 (제출된 응시만). 정오는 DB 가 제출 때 채운 exam_answers.is_correct(제출 시점 정답) — attempts·correct_count 와 같은 값.
 * 화면에 보이는 정답은 catalog 의 현재 정답 표시(선지 is_correct). 안 푼 문항(고른 선지 없음)은 오답(MA15).
 * 머리 점수·요약은 DB 확정값(sitting.correctCount·total) — 지난 모의고사 목록과 같다. 빠진 문항은 문항 목록에서만 제외하고 missingNumbers 로 알린다.
 */
export async function getExamResult(deps: LearningDeps, input: { id: string }): Promise<Result<ExamResultView>> {
  const r = await getExamSitting(deps, input);
  if (!r.ok) return r;
  const { sitting, answers } = r.data;
  if (sitting.submittedAt === null) return err(EXAM_NOT_SUBMITTED);
  try {
    const [questions, savedR] = await Promise.all([deps.catalog.questionsByIds(sitting.questionIds), savedBoxIds(deps, sitting.subjectId, "weak")]);
    if (!savedR.ok) return savedR;
    const saved = savedR.data;
    const byId = new Map(questions.map((q) => [q.id, q]));
    const numberOf = new Map(sitting.questionIds.map((id, i) => [id, i + 1]));
    const present = sitting.questionIds.filter((id) => byId.has(id)).map((id) => byId.get(id) as QuizQuestion);
    const g = gradeStored(present.map((q) => ({ id: q.id, points: q.points })), answers);
    const items = g.perQuestion.map((p) => ({
      questionId: p.questionId,
      status: p.status,
      confused: p.confused,
      item: { number: numberOf.get(p.questionId) as number, question: byId.get(p.questionId) as QuizQuestion, answer: { selectedOrds: p.selectedOrds, confused: p.confused, isCorrect: p.status === "correct" }, status: p.status },
    }));
    const groups = resultGroups(items, new Set(saved.ids));
    const missingNumbers = sitting.questionIds.flatMap((id, i) => (byId.has(id) ? [] : [i + 1]));
    const chosen = new Map(answers.map((a) => [a.questionId, a.selectedOrds.length]));
    const total = sitting.total;
    const correct = sitting.correctCount ?? 0;
    const unanswered = sitting.questionIds.filter((id) => (chosen.get(id) ?? 0) === 0).length;
    const summary: ExamSummary = { total, correct, unanswered, wrong: Math.max(0, total - correct - unanswered) };
    const elapsedSec = Math.max(0, Math.round((Date.parse(sitting.submittedAt) - Date.parse(sitting.startedAt)) / 1000)) || 0;
    return ok({
      sitting,
      score: missingNumbers.length === 0 && g.score.kind === "points" ? g.score : ratioScore(correct, total),
      summary,
      review: groups.review.map((x) => x.item),
      rest: groups.rest.map((x) => x.item),
      missingNumbers,
      submitReason: sitting.submitReason,
      elapsedSec,
    });
  } catch (e) {
    return err(msg(e));
  }
}
