import { answerList } from "./answer";
import { DEFAULT_QUESTION_FORMAT, QUESTION_FORMATS, type Choice, type QuestionFormat } from "./types";

/** 선지 수 범위 (캡틴 지시 2026-12-25: 2~10개로 전 경로 통일) */
export const MIN_CHOICES = 2;
export const MAX_CHOICES = 10;

export type FailedQuestion = { index: number; prompt: string; reason: string };

export type QuestionDraft = {
  prompt: string;
  choices: { text: string; explanation: string | null }[];
  /** 정답 선지 번호 (1부터). 목록이면 복수 정답, 빈 목록·null 이면 정답 없음(검토 필요) */
  correct: number | readonly number[] | null;
  /** 파일이 적은 정답 수 대조값 (문서 `정답수 n`, JSON answer_count). 있으면 정답 수와 같아야 한다 */
  answerCount?: number | null;
  /** 파일 읽기에서 정해진 이 문항의 오류 (예: correct_choice 와 correct_choices 를 함께 씀) */
  errors?: string[];
  explanation?: string | null;
  hint?: string | null;
};

/**
 * C1. 선지는 2~10개, 빈 선지 없음, 정답은 1..n 의 겹치지 않는 번호 목록(빈 목록·null = 검토 필요). 선지 전부가 정답이면 오류,
 * 정답 수 대조값(answerCount)이 있으면 정답 수와 같아야 한다 (format-multi-answer §A·§B).
 * 통과하면 다듬은 값을, 실패하면 이유 목록을 돌려준다.
 */
export function validateQuestion<T extends QuestionDraft>(q: T): { ok: true; value: T } | { ok: false; reasons: string[] } {
  const prompt = q.prompt.trim();
  const choices = q.choices.map((c) => ({ text: c.text.trim(), explanation: c.explanation?.trim() || null }));
  const reasons: string[] = [];
  if (!prompt) reasons.push("질문이 비어 있음");
  if (choices.length < MIN_CHOICES || choices.length > MAX_CHOICES) reasons.push(`선지가 ${choices.length}개 (${MIN_CHOICES}~${MAX_CHOICES}개여야 함)`);
  if (choices.some((c) => !c.text || c.text === "(선지 없음)")) reasons.push("빈 선지가 있음");
  const correct = answerList(q.correct);
  const out = correct.filter((o) => o < 1 || o > choices.length);
  if (out.length) reasons.push(`정답 번호 ${out.join(", ")} 가 선지 범위를 벗어남`);
  if (new Set(correct).size !== correct.length) reasons.push(`정답 번호가 겹침 (${correct.join(", ")})`);
  else if (choices.length >= MIN_CHOICES && correct.length === choices.length) reasons.push("선지 전부가 정답 (정답은 선지 수보다 적어야 함)");
  if (q.answerCount != null && q.answerCount !== correct.length) reasons.push(`정답수 ${q.answerCount} 와 정답 표시 ${correct.length}개가 다름`);
  reasons.push(...(q.errors ?? []));
  if (reasons.length) return { ok: false, reasons };
  return { ok: true, value: { ...q, prompt, choices, explanation: q.explanation?.trim() || null, hint: q.hint?.trim() || null } };
}

/** 저장 전 검증. 통과한 문항과 실패 목록을 나눈다. */
export function validateQuestions<T extends QuestionDraft>(questions: T[]): { valid: T[]; failed: FailedQuestion[] } {
  const valid: T[] = [];
  const failed: FailedQuestion[] = [];
  questions.forEach((q, index) => {
    const r = validateQuestion(q);
    if (r.ok) valid.push(r.value);
    else failed.push({ index, prompt: q.prompt.trim() || "(질문 없음)", reason: r.reasons.join(", ") });
  });
  return { valid, failed };
}

/** 선지 ord 가 1..n 연속인지 (DB 에서 읽은 선지 검사용) */
export function choicesAreSequential(choices: Pick<Choice, "ord">[]): boolean {
  return choices.every((c, i) => c.ord === i + 1);
}

/** 선지를 ord 순으로 정렬한다. 해설은 선지 객체에 붙어 있으므로 함께 움직인다 (C2) */
export function sortChoices<T extends Pick<Choice, "ord">>(choices: T[]): T[] {
  return [...choices].sort((a, b) => a.ord - b.ord);
}

/**
 * M6. 저장할 검토 필요(needs_review) 값. 정답이 없으면 항상 true(정답 없음이 우선),
 * 정답이 있으면 파일이 needs_review: true 라고 적었을 때만 true.
 */
export function needsReviewOf(q: { correct: number | readonly number[] | null; needsReview?: boolean | null }): boolean {
  return answerList(q.correct).length === 0 || q.needsReview === true;
}

/**
 * C8. 본문 형식 값 읽기. 없으면(undefined·null·빈 문자열) 기본 markdown, 알 수 없는 값은 invalid.
 * 대소문자·앞뒤 공백은 무시한다.
 */
export function parseQuestionFormat(raw: unknown): { ok: true; value: QuestionFormat } | { ok: false; raw: unknown } {
  if (raw === undefined || raw === null) return { ok: true, value: DEFAULT_QUESTION_FORMAT };
  if (typeof raw !== "string") return { ok: false, raw };
  const v = raw.trim().toLowerCase();
  if (v === "") return { ok: true, value: DEFAULT_QUESTION_FORMAT };
  return (QUESTION_FORMATS as readonly string[]).includes(v) ? { ok: true, value: v as QuestionFormat } : { ok: false, raw };
}

export function isQuestionFormat(v: unknown): v is QuestionFormat {
  return typeof v === "string" && (QUESTION_FORMATS as readonly string[]).includes(v);
}
