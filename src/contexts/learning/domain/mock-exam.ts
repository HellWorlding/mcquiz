/**
 * 모의고사(MockExam) 순수 규칙: 마감·남은 시간, 기본 시험 시간, 안 푼 번호, 채점, 결과 묶음, OMR 스크롤.
 * 시계는 인자로 받는다. DB·UI·추출(뽑기)·선지 섞기는 여기 없다.
 */

/** 시험지의 한 문항. points 는 배점(없으면 null) */
export type ExamQuestionRef = { id: string; correctOrd: number; points: number | null };

/** 응시자의 답안 한 행. selectedOrd 가 null 이면 고르지 않은 것(헷갈림만 표시한 경우 등) */
export type ExamAnswer = { questionId: string; selectedOrd: number | null; confused: boolean };

/** 응시 시각 정보. startedAt 은 ISO 문자열 */
export type ExamSittingTiming = { startedAt: string; durationSec: number };

export type ExamQuestionStatus = "correct" | "wrong" | "unanswered";

/** 문항별 채점 결과 (시험지 순서) */
export type GradedExamQuestion = {
  questionId: string;
  selectedOrd: number | null;
  correctOrd: number;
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

const toMs = (t: Date | string): number => (typeof t === "string" ? Date.parse(t) : t.getTime());

function deadlineMs(timing: ExamSittingTiming): number {
  const start = Date.parse(timing.startedAt);
  if (!Number.isFinite(start) || !Number.isFinite(timing.durationSec)) return NaN;
  return start + timing.durationSec * 1000;
}

/** 마감 시각(ISO). startedAt·durationSec 가 올바르지 않으면 null */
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

/** 마감 + 유예(초)를 지났는가. 마감 시각 정각은 아직 만료 아님(ME4: now ≤ 마감 + 유예 이면 저장 가능). 잘못된 입력은 만료로 본다 */
export function isExpired(timing: ExamSittingTiming, now: Date | string, graceSec = 0): boolean {
  const limit = deadlineMs(timing) + graceSec * 1000;
  const n = toMs(now);
  if (!Number.isFinite(limit) || !Number.isFinite(n)) return true;
  return n > limit;
}

/** 기본 시험 시간: 문항당 75초를 5분 단위로 올림, 5~180분 */
export function defaultDurationSec(questionCount: number): number {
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

/** ME9. 답안이 없거나 selectedOrd 가 null 인 문항의 시험지 번호(1부터) 오름차순 */
export function unansweredNumbers(questionIds: readonly string[], answers: readonly ExamAnswer[]): number[] {
  const byId = answerMap(answers);
  const out: number[] = [];
  questionIds.forEach((id, i) => {
    if ((byId.get(id)?.selectedOrd ?? null) === null) out.push(i + 1);
  });
  return out;
}

const hasPoints = (q: ExamQuestionRef): boolean => typeof q.points === "number" && Number.isFinite(q.points) && q.points > 0;

/** 채점. 답안에 없는 문항은 안 푼 것, 문항 목록에 없는 답안은 무시 */
export function grade(questions: readonly ExamQuestionRef[], answers: readonly ExamAnswer[]): ExamGrade {
  const byId = answerMap(answers);
  const perQuestion: GradedExamQuestion[] = questions.map((q) => {
    const a = byId.get(q.id);
    const selectedOrd = a?.selectedOrd ?? null;
    const status: ExamQuestionStatus = selectedOrd === null ? "unanswered" : selectedOrd === q.correctOrd ? "correct" : "wrong";
    return { questionId: q.id, selectedOrd, correctOrd: q.correctOrd, status, confused: a?.confused ?? false };
  });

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
  } else {
    const percent = summary.total === 0 ? 0 : Math.round((summary.correct / summary.total) * 100);
    score = { kind: "ratio", correct: summary.correct, total: summary.total, percent };
  }
  return { perQuestion, summary, score };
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
  const start = Math.floor(blockStart - (visibleRows - blockSize) / 2);
  return Math.min(Math.max(0, start), total - visibleRows);
}
