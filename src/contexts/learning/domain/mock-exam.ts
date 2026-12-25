/**
 * 모의고사(MockExam) 순수 규칙: 마감·남은 시간, 기본 시험 시간, 안 푼 번호, 채점, 결과 묶음, OMR 스크롤.
 * 시계는 인자로 받는다. DB·UI·추출(뽑기)·선지 섞기는 여기 없다.
 * 선지 ord 는 1 이상 정수만 고른 것으로 본다. 상한(1..10, 문항 선지 수)은 DB 함수와 use case 가 막는다.
 * 채점은 복수 정답 Q-25 A(고른 선지 집합 = 정답 집합일 때만 정답, @/shared/answer gradeSelection). 고른 선지가 없으면 안 푼 문항(점수상 오답, MA15).
 * 시험지 문항 id 는 서로 다르다(ME11: 시작 때 고정, DB 가 유일 보장) — 여기서 따로 검사하지 않는다.
 */
import { gradeSelection } from "@/shared/answer";
import type { QuizQuestion } from "./types";

/**
 * 응시용 문항 (ME1, D-031). 정답·해설·선지 해설·힌트·근거·단원·주제·태그·난이도·배점은 타입에 없다 —
 * 화면에서 숨기는 것이 아니라 보내지 않는다.
 * answerCount 는 정답 수(Q-26 A: 응시 중에도 개수는 보인다, MA17). 어느 선지가 정답인지는 싣지 않는다. 정답 미지정이면 0
 */
export type ExamQuestionView = { id: string; prompt: string; format: QuizQuestion["format"]; choices: { ord: number; text: string }[]; answerCount: number };

/** 풀이용 문항에서 응시에 보낼 필드만 골라 새 객체로 (복사 뒤 지우지 않는다). 선지에 is_correct 가 빠진 옛 모양이면 correct_choice 로 센다 */
export function examQuestionView(q: QuizQuestion): ExamQuestionView {
  const marked = q.choices.every((c) => typeof c.is_correct === "boolean");
  const answerCount = marked ? q.choices.filter((c) => c.is_correct).length : q.correct_choice === null ? 0 : 1;
  return { id: q.id, prompt: q.prompt, format: q.format, choices: q.choices.map((c) => ({ ord: c.ord, text: c.text })), answerCount };
}

/** 시험지의 한 문항. correctOrds 는 정답 선지 ord 들(빈 목록 = 정답 미지정 → 고르면 오답), points 는 배점(없으면 null) */
export type ExamQuestionRef = { id: string; correctOrds: readonly number[]; points: number | null };

/** 응시자의 답안 한 행. selectedOrds 가 비면 고르지 않은 것(헷갈림만 표시한 경우 등) */
export type ExamAnswer = { questionId: string; selectedOrds: readonly number[]; confused: boolean };

/** 응시 시각 정보. startedAt 은 ISO 문자열 */
export type ExamSittingTiming = { startedAt: string; durationSec: number };

export type ExamQuestionStatus = "correct" | "wrong" | "unanswered";

/** 문항별 채점 결과 (시험지 순서) */
export type GradedExamQuestion = {
  questionId: string;
  /** 고른 선지 ord 오름차순(중복·1 이상 정수가 아닌 값 제외). 빈 목록 = 안 품 */
  selectedOrds: number[];
  /** gradeStored 는 정답 번호를 보지 않으므로 null */
  correctOrds: number[] | null;
  status: ExamQuestionStatus;
  confused: boolean;
};

/** 점수: 시험지 문항 전부에 배점이 있으면 배점 합, 아니면 맞춘 수/전체 + 백분율 */
export type ExamScore = { kind: "points"; earned: number; max: number } | { kind: "ratio"; correct: number; total: number; percent: number };

/** ME14. correct + wrong + unanswered = total. 안 푼 문항은 점수상 오답 */
export type ExamSummary = { total: number; correct: number; wrong: number; unanswered: number };

export type ExamGrade = { perQuestion: GradedExamQuestion[]; summary: ExamSummary; score: ExamScore };

export const EXAM_SEC_PER_QUESTION = 75;
export const EXAM_DURATION_STEP_SEC = 300;
export const EXAM_MIN_DURATION_SEC = 5 * 60;
export const EXAM_MAX_DURATION_SEC = 180 * 60;
/** 마감 뒤 유예 초. ME4 저장 허용 경계와 ME6 지연 확정이 같은 상수를 쓴다 */
export const EXAM_GRACE_SEC = 5;
/** Date 가 표현할 수 있는 최대 |ms| */
const MAX_DATE_MS = 8.64e15;

const toMs = (t: Date | string): number => (typeof t === "string" ? Date.parse(t) : t.getTime());

function deadlineMs(timing: ExamSittingTiming): number {
  const start = Date.parse(timing.startedAt);
  const dur = timing.durationSec;
  if (!Number.isFinite(start) || !Number.isFinite(dur) || dur <= 0) return NaN;
  const ms = start + dur * 1000;
  return Math.abs(ms) <= MAX_DATE_MS ? ms : NaN;
}

/** 마감 시각(ISO). startedAt·durationSec(0 이하 포함)가 올바르지 않거나 Date 범위를 넘으면 null */
export function deadlineOf(timing: ExamSittingTiming): string | null {
  const ms = deadlineMs(timing);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** 남은 초(올림 정수, 0 이상). 마감 시각 이후·잘못된 입력이면 0 */
export function remainingSec(timing: ExamSittingTiming, now: Date | string): number {
  const left = deadlineMs(timing) - toMs(now);
  if (!Number.isFinite(left) || left <= 0) return 0;
  return Math.ceil(left / 1000);
}

/** 마감 + 유예(초)를 지났는가. 마감 시각 정각은 아직 만료 아님(ME4: now ≤ 마감 + 유예 이면 저장 가능). 잘못된 입력은 만료로 본다. graceSec 음수·NaN 은 0 */
export function isExpired(timing: ExamSittingTiming, now: Date | string, graceSec = EXAM_GRACE_SEC): boolean {
  const grace = Number.isFinite(graceSec) && graceSec > 0 ? graceSec : 0;
  const limit = deadlineMs(timing) + grace * 1000;
  const n = toMs(now);
  if (!Number.isFinite(limit) || !Number.isFinite(n)) return true;
  return n > limit;
}

/** 기본 시험 시간: 문항당 75초를 5분 단위로 올림, 5~180분 */
export function defaultDurationSec(questionCount: number): number {
  if (questionCount === Infinity) return EXAM_MAX_DURATION_SEC;
  const n = Number.isFinite(questionCount) && questionCount > 0 ? Math.ceil(questionCount) : 0;
  const rounded = Math.ceil((n * EXAM_SEC_PER_QUESTION) / EXAM_DURATION_STEP_SEC) * EXAM_DURATION_STEP_SEC;
  return Math.min(EXAM_MAX_DURATION_SEC, Math.max(EXAM_MIN_DURATION_SEC, rounded));
}

/** 응시자가 고를 수 있는 시험 시간: 5~180분, 5분 배수 */
export function isValidDurationSec(sec: number): boolean {
  return Number.isInteger(sec) && sec >= EXAM_MIN_DURATION_SEC && sec <= EXAM_MAX_DURATION_SEC && sec % EXAM_DURATION_STEP_SEC === 0;
}

/** 같은 문항의 답안이 여럿이면 마지막 것을 쓴다. 문항 목록에 없는 답안은 호출 쪽에서 무시된다 */
function answerMap(answers: readonly ExamAnswer[]): Map<string, ExamAnswer> {
  return new Map(answers.map((a) => [a.questionId, a]));
}

/** 고른 선지로 인정하는 ord: 1 이상 정수(중복 제거, 오름차순). 그 밖(0·음수·소수·NaN)은 버린다 — 남는 것이 없으면 안 푼 것 */
function chosenOrds(a: ExamAnswer | undefined): number[] {
  const ords = (a?.selectedOrds ?? []).filter((o) => typeof o === "number" && Number.isInteger(o) && o >= 1);
  return [...new Set(ords)].sort((x, y) => x - y);
}

/** ME9. 답안이 없거나 고른 선지(1 이상 정수)가 없는 문항의 시험지 번호(1부터) 오름차순 */
export function unansweredNumbers(questionIds: readonly string[], answers: readonly ExamAnswer[]): number[] {
  const byId = answerMap(answers);
  const out: number[] = [];
  questionIds.forEach((id, i) => {
    if (chosenOrds(byId.get(id)).length === 0) out.push(i + 1);
  });
  return out;
}

const hasPoints = (q: Pick<ExamQuestionRef, "points">): boolean => typeof q.points === "number" && Number.isFinite(q.points) && q.points > 0;

/** 채점(응시 중 화면·검증용, DB exam_finalize 와 같은 규칙). 답안에 없는 문항은 안 푼 것, 문항 목록에 없는 답안은 무시. 정답 미지정 문항을 고르면 오답 */
export function grade(questions: readonly ExamQuestionRef[], answers: readonly ExamAnswer[]): ExamGrade {
  const byId = answerMap(answers);
  const perQuestion: GradedExamQuestion[] = questions.map((q) => {
    const a = byId.get(q.id);
    const selectedOrds = chosenOrds(a);
    const status: ExamQuestionStatus = selectedOrds.length === 0 ? "unanswered" : gradeSelection(q.correctOrds, selectedOrds) === true ? "correct" : "wrong";
    return { questionId: q.id, selectedOrds, correctOrds: [...new Set(q.correctOrds)].sort((x, y) => x - y), status, confused: a?.confused ?? false };
  });
  return tally(questions, perQuestion);
}

/** 저장된 답안(DB 가 제출 때 채운 isCorrect)으로 채점. 답안 행 없음·선지 없음 → 안 품, isCorrect true → 맞음, 그 외 → 틀림. 점수 규칙은 grade() 와 같다 */
export function gradeStored(
  questions: readonly Pick<ExamQuestionRef, "id" | "points">[],
  answers: readonly (ExamAnswer & { isCorrect: boolean | null })[],
): ExamGrade {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const perQuestion: GradedExamQuestion[] = questions.map((q) => {
    const a = byId.get(q.id);
    const selectedOrds = chosenOrds(a);
    const status: ExamQuestionStatus = selectedOrds.length === 0 ? "unanswered" : a?.isCorrect === true ? "correct" : "wrong";
    return { questionId: q.id, selectedOrds, correctOrds: null, status, confused: a?.confused ?? false };
  });
  return tally(questions, perQuestion);
}

/** 요약과 점수: 시험지 문항 전부에 배점이 있으면 배점 합, 아니면 맞춘 수/전체 + 백분율 */
function tally(questions: readonly Pick<ExamQuestionRef, "points">[], perQuestion: GradedExamQuestion[]): ExamGrade {
  const summary: ExamSummary = { total: perQuestion.length, correct: 0, wrong: 0, unanswered: 0 };
  for (const g of perQuestion) summary[g.status]++;

  let score: ExamScore;
  if (questions.length > 0 && questions.every(hasPoints)) {
    let earned = 0;
    let max = 0;
    questions.forEach((q, i) => {
      max += q.points as number;
      if (perQuestion[i].status === "correct") earned += q.points as number;
    });
    score = { kind: "points", earned, max };
  } else score = ratioScore(summary.correct, summary.total);
  return { perQuestion, summary, score };
}

/** 맞춘 수/전체 + 백분율. 정수 곱을 먼저 해 부동소수 오차를 피한다. 만점이 아니면 100 으로 반올림하지 않는다(팀장 결정) */
export function ratioScore(correct: number, total: number): ExamScore {
  const raw = total === 0 ? 0 : Math.round((correct * 100) / total);
  return { kind: "ratio", correct, total, percent: correct < total ? Math.min(99, raw) : raw };
}

/** 결과 화면 두 묶음. review = 틀림 ∪ 안 푼 ∪ 헷갈림 ∪ 저장함에 있는 것, rest = 나머지 맞은 문항. 둘 다 시험지 순서 */
export function resultGroups<T extends Pick<GradedExamQuestion, "questionId" | "status" | "confused">>(
  perQuestion: readonly T[],
  savedQuestionIds: ReadonlySet<string>,
): { review: T[]; rest: T[] } {
  const review: T[] = [];
  const rest: T[] = [];
  for (const g of perQuestion) {
    if (g.status !== "correct" || g.confused || savedQuestionIds.has(g.questionId)) review.push(g);
    else rest.push(g);
  }
  return { review, rest };
}

/**
 * OMR 패널 자동 스크롤: 현재 문항(0부터)이 든 blockSize 묶음이 보이는 visibleRows 행의 가운데 오도록 하는 첫 행 인덱스.
 * 0 ≤ 결과 ≤ max(0, total − visibleRows).
 */
export function omrScrollStart(currentIndex: number, total: number, visibleRows = 20, blockSize = 5): number {
  if (!(total > visibleRows) || visibleRows <= 0 || blockSize <= 0) return 0;
  const cur = Math.min(Math.max(0, Math.floor(Number.isFinite(currentIndex) ? currentIndex : 0)), total - 1);
  const blockStart = Math.floor(cur / blockSize) * blockSize;
  const maxStart = total - visibleRows;
  let start = Math.floor(blockStart - (visibleRows - blockSize) / 2);
  start = Math.min(Math.max(0, start), maxStart);
  // 묶음이 보이는 행보다 커도 현재 문항은 반드시 보이게
  start = Math.min(start, cur);
  start = Math.max(start, cur - visibleRows + 1);
  return Math.min(Math.max(0, start), maxStart);
}
