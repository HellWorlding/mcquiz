import { gradeSelection } from "@/shared/answer";
import type { Attempt, QuestionStat, QuizChoice, SessionAnswer } from "./types";

/**
 * 원래 문항 번호: "단원번호.문항번호" (예: 1.12). 단원이 없거나 단원 번호가 없으면 문항 번호만.
 * 단원 번호는 문항이 속한 단원 자신의 no 다 (상위 단원 번호가 아니다).
 */
export function questionNumberLabel(unitNo: number | null | undefined, ord: number): string {
  return unitNo == null ? String(ord) : `${unitNo}.${ord}`;
}

/** 문항 id → 번호 라벨. units 는 unit_id → no */
export function questionNumbers(questions: readonly { id: string; unit_id: string | null; ord: number }[], unitNos: ReadonlyMap<string, number | null>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const q of questions) out[q.id] = questionNumberLabel(q.unit_id ? unitNos.get(q.unit_id) : null, q.ord);
  return out;
}

/**
 * 화면에 보이는 표시: 빼기(dismissed)가 저장·헷갈림을 덮는다.
 * 밑의 값(saved·confused)은 그대로 두므로 빼기를 되돌리면 원래 표시가 돌아온다.
 */
export function visibleMarks(saved: boolean, confused: boolean, dismissed: boolean): { saved: boolean; confused: boolean } {
  return dismissed ? { saved: false, confused: false } : { saved, confused };
}

type AnswerLike = { selectedOrds: readonly number[] } | undefined;
/** 답함 = 고른 선지가 1개 이상 (헷갈림만 누른 문항은 미응답) */
export const isAnswered = (a: AnswerLike) => a != null && a.selectedOrds.length > 0;

const isOrd = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x);

/** 저장된 답 한 개의 고른 선지 목록. 새 모양 selectedOrds 가 있으면 그것, 옛 모양(selectedOrd 하나)이면 [그 ord], 없으면 빈 목록 */
export function selectedOrdsOf(a: { selectedOrds?: unknown; selectedOrd?: unknown }): number[] {
  if (Array.isArray(a.selectedOrds)) return [...new Set(a.selectedOrds.filter(isOrd))].sort((x, y) => x - y);
  return isOrd(a.selectedOrd) ? [a.selectedOrd] : [];
}

/**
 * 고른 선지를 선지의 is_correct 로 채점 (MA12·MA13). DB 함수 learning.record_attempt 와 같은 규칙.
 * is_correct 가 빠진 선지가 있으면 정답을 모르는 것이므로 "missing" — 조용히 미채점(null)으로 넘기지 않게 부르는 쪽이 거른다
 */
export function gradeQuizAnswer(choices: readonly QuizChoice[], selected: readonly number[]): boolean | null | "missing" {
  if (choices.some((c) => typeof c.is_correct !== "boolean")) return "missing";
  return gradeSelection(choices.filter((c) => c.is_correct).map((c) => c.ord), selected);
}

/** 진행 문서(quiz_sessions.answers jsonb) → SessionAnswer. 이 변경 전에 저장된 옛 모양(selectedOrd)도 읽는다 */
export function normalizeSessionAnswers(raw: unknown): Record<string, SessionAnswer> {
  const out: Record<string, SessionAnswer> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [qid, a] of Object.entries(raw as Record<string, Record<string, unknown> | null>)) {
    if (!a || typeof a !== "object") continue;
    const elapsed = typeof a.elapsedSec === "number" ? a.elapsedSec : null;
    out[qid] = { selectedOrds: selectedOrdsOf(a), isCorrect: typeof a.isCorrect === "boolean" ? a.isCorrect : null, confused: a.confused === true, elapsedSec: elapsed };
  }
  return out;
}

/** 아직 답을 고르지 않은 문항 수 (헷갈림만 누른 문항도 미응답) */
export function unansweredCount(questionIds: readonly string[], answers: Readonly<Record<string, AnswerLike>>): number {
  return questionIds.filter((id) => !isAnswered(answers[id])).length;
}

/** 첫 미응답 문항의 위치. 다 풀었으면 -1 */
export function firstUnansweredIndex(questionIds: readonly string[], answers: Readonly<Record<string, AnswerLike>>): number {
  return questionIds.findIndex((id) => !isAnswered(answers[id]));
}

/**
 * 새 퀴즈를 열 때 헷갈림을 켠 채로 시작할 문항.
 * 마지막 빼기 이후 헷갈림 표시가 있고(confusedAfter), 가장 최근 풀이도 헷갈림이면 이어진다.
 * 최근 풀이에서 헷갈림을 껐으면(다시 끄기) 이어지지 않는다.
 * attempts 는 created_at 오름차순.
 */
export function carriedConfusedIds(stats: readonly Pick<QuestionStat, "questionId" | "confusedAfter">[], attempts: readonly Pick<Attempt, "questionId" | "confused">[]): string[] {
  const last = new Map<string, boolean>();
  for (const a of attempts) last.set(a.questionId, a.confused);
  return stats.filter((s) => s.confusedAfter && last.get(s.questionId) === true).map((s) => s.questionId);
}
