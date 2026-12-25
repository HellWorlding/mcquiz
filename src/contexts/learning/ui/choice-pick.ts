/**
 * 풀이 화면(QuizRunner)·개념 확인(LessonCheck)의 선지 고르기 계산 (복수 정답 10/12, 순수).
 * 정답이 k 개면 k 개를 고르는 순간 채점한다. 그 전에는 누를 때마다 고름·해제(토글). k = 1 이면 지금처럼 누르면 바로 채점.
 * 채점 규칙은 domain(gradeQuizAnswer)·shared(gradeSelection) 를 그대로 쓴다 — 서버 learning.record_attempt 가 같은 규칙으로 다시 채점한다.
 */
import { gradeSelection } from "@/shared/answer";
import { gradeQuizAnswer } from "../domain/runner";
import type { QuizQuestion } from "../domain/types";

type Q = Pick<QuizQuestion, "choices" | "correct_choice">;

/** 정답 선지 ord (오름차순). 선지에 is_correct 가 빠진 옛 모양이면 correct_choice 하나 */
export function correctOrdsOf(q: Q): number[] {
  if (q.choices.some((c) => typeof c.is_correct !== "boolean")) return q.correct_choice == null ? [] : [q.correct_choice];
  return q.choices.filter((c) => c.is_correct).map((c) => c.ord).sort((a, b) => a - b);
}

/** 채점에 필요한 고른 개수 = 정답 수. 정답 없는 문항은 1 (하나 누르면 기록하고 미채점 — 지금 동작) */
export const pickTarget = (q: Q): number => Math.max(1, correctOrdsOf(q).length);

/**
 * 선지 하나를 눌렀을 때. 이미 고른 것이면 해제, 아니면 더한다.
 * 고른 수가 target 에 닿으면 { submit } (채점·기록할 목록), 아니면 { pending } (아직 고르는 중)
 */
export function pickChoice(pending: readonly number[], ord: number, target: number): { pending: number[] } | { submit: number[] } {
  if (pending.includes(ord)) return { pending: pending.filter((o) => o !== ord) };
  const next = [...pending, ord];
  return next.length >= target ? { submit: [...next].sort((a, b) => a - b) } : { pending: next };
}

/**
 * 고르는 중 목록을 지금 문항에 맞춘다: 그 문항의 선지 ord 만, 중복 없이, 많아야 target-1 개.
 * 탭 스냅샷에서 되살린 목록이 낡았을 때(그 사이 정답 수·선지가 바뀜) 단일 문항이 두 선지로 제출되거나 첫 누름이 해제가 되지 않게
 */
export function cleanPicks(pending: readonly number[], choiceOrds: readonly number[], target: number): number[] {
  const ok = new Set(choiceOrds);
  return [...new Set(pending.filter((o) => ok.has(o)))].slice(0, Math.max(0, target - 1));
}

/** 화면에 먼저 보일 채점 (MA12·MA13). is_correct 가 빠진 옛 모양이면 correct_choice 로 */
export function gradeQuiz(q: Q, selected: readonly number[]): boolean | null {
  const g = gradeQuizAnswer(q.choices, selected);
  return g === "missing" ? gradeSelection(correctOrdsOf(q), selected) : g;
}

/** 채점 뒤 선지 하나의 표시: 맞게 고름 · 잘못 고름 · 놓친 정답 · 그 밖 */
export type ChoiceMark = "correct" | "wrong" | "missed" | "rest";
export function choiceMark(isAnswer: boolean, picked: boolean): ChoiceMark {
  if (picked) return isAnswer ? "correct" : "wrong";
  return isAnswer ? "missed" : "rest";
}

/** 단축키 → 보이는 자리(0부터). 1~9 → 0~8, 0 → 9 (10번 선지). 그 밖은 null */
export function shortcutIndex(key: string): number | null {
  if (!/^[0-9]$/.test(key)) return null;
  return key === "0" ? 9 : Number(key) - 1;
}

/** 탭 스냅샷 글에 함께 적어 둔 "고르는 중" 목록 (문항 id → ord 목록). 없거나 모양이 틀리면 빈 객체 */
export function pendingPicksOf(raw: string | null): Record<string, number[]> {
  try {
    const picks = (JSON.parse(raw ?? "null") as { picks?: unknown } | null)?.picks;
    if (!picks || typeof picks !== "object" || Array.isArray(picks)) return {};
    const out: Record<string, number[]> = {};
    for (const [qid, v] of Object.entries(picks)) {
      const ords = Array.isArray(v) ? [...new Set(v.filter((x): x is number => Number.isInteger(x)))] : [];
      if (ords.length > 0) out[qid] = ords;
    }
    return out;
  } catch {
    return {};
  }
}
