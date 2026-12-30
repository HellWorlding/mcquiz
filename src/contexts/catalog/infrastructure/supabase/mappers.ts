import type { Row } from "@/shared/db/types";
import { singleCorrectOrd } from "../../domain/answer";
import type { Category, ModeOverviewRow } from "../../domain/category";
import type { Choice, Collection, CollectionScope, Question, QuestionSet, Subject, Unit, Visibility } from "../../domain/types";

export const toSubject = (r: Row<"catalog", "subjects">): Subject => ({ id: r.id, name: r.name, visibility: r.visibility as Visibility, createdAt: r.created_at, ownerId: r.owner_id, examOnly: r.exam_only, categoryId: r.category_id, shortName: r.short_name, slug: r.slug });

export const toUnit = (r: Row<"catalog", "units">): Unit => ({ id: r.id, subjectId: r.subject_id, parentId: r.parent_id, no: r.no, title: r.title, sort: r.sort, priority: r.priority, slug: r.slug });

type ChoiceRow = Pick<Row<"catalog", "choices">, "ord" | "text" | "explanation" | "is_correct">;

/** 선지 행 → 선지. 정답 표시(is_correct)는 선지 객체에 실려 함께 이동한다 (MA19) */
export const toChoice = (r: ChoiceRow): Choice => ({ ord: r.ord, text: r.text, explanation: r.explanation, isCorrect: r.is_correct });

/** 선지를 ord 순으로 바꾸고, 옛 정답 번호(correctChoice)는 선지의 정답 표시에서 계산한다 (MA9 호환값) */
export const toChoicesAndCorrect = (rows: ChoiceRow[] | null | undefined): { choices: Choice[]; correctChoice: number | null } => {
  const choices = [...(rows ?? [])].sort((a, b) => a.ord - b.ord).map(toChoice);
  return { choices, correctChoice: singleCorrectOrd(choices) };
};

export const toQuestion = (r: Row<"catalog", "questions"> & { choices: ChoiceRow[] | null }): Question => ({
  id: r.id,
  subjectId: r.subject_id,
  unitId: r.unit_id,
  setId: r.set_id,
  kind: r.kind === "check" ? "check" : "normal",
  lessonId: r.lesson_id,
  ord: r.ord,
  prompt: r.prompt,
  ...toChoicesAndCorrect(r.choices),
  explanation: r.explanation,
  hint: r.hint,
  topic: r.topic,
  difficulty: r.difficulty,
  trapTypes: r.trap_types ?? [],
  tags: r.tags ?? [],
  points: r.points,
  needsReview: r.needs_review,
  unitConfidence: r.unit_confidence,
  sourceQuote: r.source_quote,
  sourcePage: r.source_page,
  format: r.format === "plain" ? "plain" : "markdown",
});

export const toSet = (r: Row<"catalog", "question_sets"> & { questions?: { count: number }[] | null }): QuestionSet => ({
  id: r.id,
  subjectId: r.subject_id,
  title: r.title,
  sourceFilename: r.source_filename,
  createdBy: r.created_by,
  createdAt: r.created_at,
  ...(r.questions ? { questionCount: r.questions[0]?.count ?? 0 } : {}),
});

export const toCollection = (r: Row<"catalog", "collections">): Collection => ({
  id: r.id,
  subjectId: r.subject_id,
  parentId: r.parent_id,
  title: r.title,
  sort: r.sort,
  scope: r.scope as CollectionScope,
  createdBy: r.created_by,
});

export function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  if (res.data === null) throw new Error("데이터가 없습니다.");
  return res.data;
}

export function check(res: { error: { message: string } | null }): void {
  if (res.error) throw new Error(res.error.message);
}

export const toCategory = (r: Row<"catalog", "categories">): Category => ({ id: r.id, name: r.name, sort: r.sort, createdAt: r.created_at, slug: r.slug });

type OverviewRow = { mode: string; category_id: string | null; category_name: string | null; category_sort: number | null; subject_id: string; subject_name: string; short_name: string | null; visibility: string; exam_only: boolean; content_count: number; category_slug?: string | null; subject_slug?: string | null };
/** 생성된 타입은 함수 결과 열을 전부 non-null 로 적지만, 대분류 없는 과목은 category_* 와 short_name 이 null 이다 */
export const toModeOverviewRow = (r: OverviewRow): ModeOverviewRow => ({
  mode: r.mode as ModeOverviewRow["mode"],
  categoryId: r.category_id,
  categoryName: r.category_name,
  categorySort: r.category_sort,
  subjectId: r.subject_id,
  subjectName: r.subject_name,
  shortName: r.short_name,
  visibility: r.visibility,
  examOnly: r.exam_only,
  contentCount: r.content_count,
  categorySlug: r.category_slug ?? null,
  subjectSlug: r.subject_slug ?? null,
});
