import { z } from "zod";
import { MAX_CHOICES, MIN_CHOICES, parseQuestionFormat } from "../question";
import { emptyQuestion, type OptionalField, type ParsedQuestion, type ParseResult } from "./types";
import { unitNoFromTitle } from "./targets";
import { hasYearLike, unitNoCandidates } from "./unit-no";

/** JSON 키 → 선택 열 (키가 있으면 null 이어도 "적은 것" — 덮어쓰기 때 지운다) */
const GIVEN_KEYS: [string, OptionalField][] = [
  ["hint", "hint"], ["topic", "topic"], ["tags", "tags"], ["trap_types", "trapTypes"],
  ["source_quote", "sourceQuote"], ["source_page", "sourcePage"], ["points", "points"], ["difficulty", "difficulty"],
];

const choiceSchema = z.union([
  z.string(),
  z.object({
    ord: z.number().int().optional(),
    text: z.string(),
    explanation: z.string().nullable().optional(),
  }),
]);

const optionSchema = z.object({ id: z.union([z.string(), z.number()]), text: z.string(), explanation: z.string().nullable().optional() });

const questionSchema = z.object({
  no: z.number().int().optional(),
  prompt: z.string().optional(),
  question: z.string().optional(),
  // Claude 퀴즈 형식: options + correct_option_id
  options: z.array(optionSchema).optional(),
  correct_option_id: z.union([z.string(), z.number()]).nullable().optional(),
  choice_count: z.number().int().optional(),
  correct_choice: z.number().int().nullable().optional(),
  // 복수 정답 (format-multi-answer §B): 선지 ord 목록. 단일 정답 필드와 함께 쓰면 그 문항 오류. answer_count 는 정답 수 대조값
  correct_choices: z.array(z.number().int()).nullable().optional(),
  answer_count: z.number().int().nullable().optional(),
  correct: z.number().int().nullable().optional(),
  answer: z.union([z.number().int(), z.string()]).nullable().optional(),
  choices: z.array(choiceSchema).optional(),
  explanation: z.string().nullable().optional(),
  hint: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  points: z.number().nullable().optional(),
  lecture_no: z.number().int().nullable().optional(),
  unit_no: z.number().int().nullable().optional(),
  unit: z.union([z.number().int(), z.string()]).nullable().optional(),
  topic: z.string().nullable().optional(),
  difficulty: z.string().nullable().optional(),
  trap_types: z.array(z.string()).nullable().optional(),
  source_quote: z.string().nullable().optional(),
  source_page: z.union([z.number(), z.string()]).nullable().optional(),
  subject: z.string().nullable().optional(),
  unit_path: z.array(z.string()).nullable().optional(),
  // 불리언이 아니면 파일 전체를 거부하지 않고 경고만 (예전처럼 무시 + 경고)
  needs_review: z.unknown().optional(),
  // 본문 형식 (C8): "markdown"(기본) | "plain". 모르는 값은 파일 전체를 거부하지 않고 경고만
  format: z.unknown().optional(),
});

const DIFFICULTIES = new Set(["easy", "medium", "hard", "very_hard"]);
const DIFFICULTY_ALIASES: Record<string, "easy" | "medium" | "hard" | "very_hard"> = {
  하: "easy", 쉬움: "easy", 중: "medium", 보통: "medium", 상: "hard", 어려움: "hard", 최상: "very_hard", 매우어려움: "very_hard",
};

const fileSchema = z.union([
  z.array(questionSchema),
  z.object({
    questions: z.array(questionSchema),
    title: z.string().nullable().optional(),
    subject: z.string().nullable().optional(),
    unit_path: z.array(z.string()).nullable().optional(),
    unit_no: z.number().int().optional(),
    lecture_no: z.number().int().optional(),
  }),
]);

export function looksLikeJson(text: string): boolean {
  const t = text.trim();
  return (t.startsWith("[") && t.endsWith("]")) || (t.startsWith("{") && t.endsWith("}"));
}

export function parseJsonQuestions(text: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { questions: [], warnings: [`JSON 파싱 실패: ${(e as Error).message}`], format: "none" };
  }
  const parsed = fileSchema.safeParse(data);
  if (!parsed.success) {
    return { questions: [], warnings: [`JSON 형식이 맞지 않습니다: ${parsed.error.issues[0]?.message ?? ""}`], format: "none" };
  }
  const file = Array.isArray(parsed.data) ? null : parsed.data;
  const fileUnit = file ? (file.unit_no ?? file.lecture_no ?? null) : null;
  const fileSubject = file?.subject?.trim() || null;
  const fileUnitPath = file?.unit_path?.length ? file.unit_path.map((u) => u.trim()).filter(Boolean) : null;
  const list = Array.isArray(parsed.data) ? parsed.data : parsed.data.questions;
  const questions: ParsedQuestion[] = list.map((item, i) => {
    const q = emptyQuestion(item.no ?? i + 1);
    q.prompt = (item.prompt ?? item.question ?? "").trim();
    q.given = GIVEN_KEYS.filter(([k]) => k in item).map(([, f]) => f);
    let correctFromOptions: number | null = null;
    let choices: { ord: number; text: string; explanation: string | null }[];
    if (item.options && item.options.length) {
      // Claude 퀴즈 형식: options 순서가 곧 ord
      choices = item.options.map((o, idx) => ({ ord: idx + 1, text: o.text, explanation: o.explanation ?? null }));
      if (item.correct_option_id !== null && item.correct_option_id !== undefined) {
        const idx = item.options.findIndex((o) => String(o.id) === String(item.correct_option_id));
        correctFromOptions = idx >= 0 ? idx + 1 : null;
        if (idx < 0) q.warnings.push(`correct_option_id "${item.correct_option_id}" 에 맞는 option 이 없습니다.`);
      }
    } else {
      choices = (item.choices ?? [])
        .map((c, idx) =>
          typeof c === "string"
            ? { ord: idx + 1, text: c, explanation: null }
            : { ord: c.ord ?? idx + 1, text: c.text, explanation: c.explanation ?? null },
        )
        .sort((a, b) => a.ord - b.ord);
    }
    q.choices = choices.map((c) => ({ text: c.text.trim(), explanation: c.explanation?.trim() || null }));
    q.subjectName = item.subject?.trim() || fileSubject;
    q.unitPath = item.unit_path?.length ? item.unit_path.map((u) => u.trim()).filter(Boolean) : fileUnitPath;
    let correct: number | null = item.correct_choice ?? item.correct ?? correctFromOptions ?? null;
    if (correct === null && item.answer !== null && item.answer !== undefined) {
      const n = typeof item.answer === "number" ? item.answer : parseInt(item.answer, 10);
      correct = Number.isFinite(n) ? n : null;
    }
    q.correct = item.correct_choices ?? (correct === null ? [] : [correct]);
    const singles = (["correct_choice", "correct", "answer", "correct_option_id"] as const).filter((k) => item[k] != null);
    if (item.correct_choices != null && singles.length) (q.errors ??= []).push(`correct_choices 와 ${singles.join("·")} 를 함께 쓸 수 없음 (하나만)`);
    if (item.answer_count != null) q.answerCount = item.answer_count;
    q.explanation = item.explanation?.trim() || null;
    q.hint = item.hint?.trim() || q.hint;
    q.tags = item.tags ?? [];
    q.points = item.points ?? null;
    if (typeof item.needs_review === "boolean") q.needsReview = item.needs_review;
    else if (item.needs_review !== undefined && item.needs_review !== null) q.warnings.push(`needs_review 는 true/false 여야 합니다 (${JSON.stringify(item.needs_review)} 는 무시).`);
    // null·빈 문자열은 "지정 안 함" (덮어쓰기 때 기존 값 유지)
    if (item.format !== undefined && item.format !== null && !(typeof item.format === "string" && item.format.trim() === "")) {
      const f = parseQuestionFormat(item.format);
      if (f.ok) q.format = f.value;
      else q.warnings.push(`format 은 "markdown" 또는 "plain" 이어야 합니다 (${JSON.stringify(item.format)} 는 무시, 기본 markdown).`);
    }
    q.topic = item.topic?.trim() || null;
    const d = item.difficulty?.trim().toLowerCase();
    q.difficulty = d ? (DIFFICULTIES.has(d) ? (d as typeof q.difficulty) : (DIFFICULTY_ALIASES[d] ?? null)) : null;
    if (d && q.difficulty === null) q.warnings.push(`난이도 "${item.difficulty}" 를 알 수 없어 비웠습니다 (easy/medium/hard/very_hard).`);
    q.trapTypes = (item.trap_types ?? []).map((t) => t.trim()).filter(Boolean);
    q.sourceQuote = item.source_quote?.trim() || null;
    const sp = item.source_page === null || item.source_page === undefined ? NaN : Number(item.source_page);
    q.sourcePage = Number.isFinite(sp) ? Math.trunc(sp) : null;
    const unitRaw = item.lecture_no ?? item.unit_no ?? (typeof item.unit === "number" ? item.unit : null) ?? fileUnit;
    q.unitHint = unitRaw ?? null;
    if (typeof item.unit === "string" && q.unitHint === null) {
      // 첫 번호 후보. 연도("2022 개정 교육과정")는 번호로 읽지 않고, 연도가 있으면 표지("4강", "Unit 3")가 있을 때만 번호로 본다
      // ("2024년 3월 모의고사" 의 3 은 월이다)
      q.unitHint = hasYearLike(item.unit) ? unitNoFromTitle(item.unit) : (unitNoCandidates(item.unit)[0] ?? null);
    }
    const n = q.choices.length;
    if (n < MIN_CHOICES || n > MAX_CHOICES) q.warnings.push(`선지가 ${n}개입니다 (${MIN_CHOICES}~${MAX_CHOICES}개).`);
    if (q.correct.some((o) => o < 1 || o > n)) {
      q.warnings.push(`정답 번호(${q.correct.join(", ")})가 범위를 벗어납니다.`);
      q.correct = [];
    }
    if (!q.correct.length) q.warnings.push("정답이 없습니다. 미리보기에서 지정하세요.");
    return q;
  });
  return { questions, warnings: [], format: "json", title: file?.title?.trim() || null };
}
