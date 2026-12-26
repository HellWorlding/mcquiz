import type { CatalogQuestions, CatalogScope } from "../application/ports";
import type { LearningUnit, QuizQuestion } from "../domain/types";
import { examQuestionView } from "../domain/mock-exam";
import type { Result } from "@/shared/result";

/**
 * Catalog 공개 API 중 Learning 이 쓰는 부분 (PRD-04 §4 catalog 의 이름·모양을 구조적으로 선언).
 * 실제 CatalogApi 객체를 그대로 넘기면 된다. 이름이 다르면 typecheck 가 이 파일에서 알려 준다.
 */
export type CatalogApiSubset = {
  getSubject(id: string): Promise<{ id: string; name: string; examOnly: boolean } | null>;
  getCollection(id: string): Promise<{ id: string; subjectId: string } | null>;
  listUnits(subjectId: string): Promise<{ id: string; parentId: string | null; no: number | null; title: string; sort: number; priority: number | null }[]>;
  listSets(subjectId: string): Promise<Result<{ id: string; title: string; createdAt: string }[]>>;
  getSet(id: string): Promise<{ id: string; title: string; subjectId: string } | null>;
  questionIds(scope: CatalogScope): Promise<string[]>;
  questionsByIds(ids: string[]): Promise<CatalogQuestionShape[]>;
};

export type CatalogQuestionShape = {
  id: string;
  subjectId: string;
  unitId: string | null;
  setId: string | null;
  ord: number;
  prompt: string;
  /** isCorrect: 정답 선지면 true (catalog choices.is_correct) */
  choices: { ord: number; text: string; explanation: string | null; isCorrect?: boolean }[];
  /** 전환 기간 호환값: 정답 선지가 1개면 그 ord, 아니면 null (MA9) */
  correctChoice: number | null;
  explanation: string | null;
  hint: string | null;
  topic: string | null;
  difficulty: string | null;
  trapTypes: string[];
  tags: string[];
  points: number | null;
  needsReview: boolean;
  sourceQuote: string | null;
  sourcePage: number | null;
  sourceUrl?: string | null;
  /** 본문 형식 (catalog C8). 없으면 markdown */
  format?: "markdown" | "plain";
};

/** Catalog 의 Question(camelCase) → 풀이 화면·내보내기용 QuizQuestion(snake_case) */
export function toQuizQuestion(q: CatalogQuestionShape): QuizQuestion {
  return {
    id: q.id,
    subject_id: q.subjectId,
    unit_id: q.unitId,
    set_id: q.setId,
    ord: q.ord,
    prompt: q.prompt,
    correct_choice: q.correctChoice,
    explanation: q.explanation,
    hint: q.hint,
    topic: q.topic,
    difficulty: q.difficulty,
    trap_types: q.trapTypes ?? [],
    tags: q.tags ?? [],
    points: q.points,
    needs_review: q.needsReview,
    source_quote: q.sourceQuote,
    source_page: q.sourcePage,
    source_url: q.sourceUrl ?? null,
    format: q.format === "plain" ? "plain" : "markdown",
    // 정답 표시는 선지 객체에 실어 넘긴다(MA19). 문항마다 다시 읽지 않는다 — 변환은 순수 (§7-15)
    choices: [...q.choices].sort((a, b) => a.ord - b.ord).map((c) => ({ ord: c.ord, text: c.text, explanation: c.explanation, ...(c.isCorrect === undefined ? {} : { is_correct: c.isCorrect }) })),
  };
}

export function toLearningUnit(u: Awaited<ReturnType<CatalogApiSubset["listUnits"]>>[number]): LearningUnit {
  return { id: u.id, parent_id: u.parentId, no: u.no, title: u.title, sort: u.sort, priority: u.priority };
}

/** CatalogQuestions 포트 구현 */
export function catalogQuestions(catalog: CatalogApiSubset): CatalogQuestions {
  const questionsByIds = async (ids: string[]) => (ids.length === 0 ? [] : (await catalog.questionsByIds(ids)).map(toQuizQuestion));
  return {
    questionsByIds,
    examQuestionsByIds: async (ids) => (await questionsByIds(ids)).map(examQuestionView),
    questionIds: (scope) => catalog.questionIds(scope),
    async listUnits(subjectId) {
      return (await catalog.listUnits(subjectId)).map(toLearningUnit);
    },
    // 조회 오류는 Result 로 돌려 "세트 없음" 과 구분한다
    listSets: (subjectId) => catalog.listSets(subjectId),
    async getSet(setId) {
      const s = await catalog.getSet(setId);
      return s ? { id: s.id, title: s.title, subjectId: s.subjectId } : null;
    },
    async getSubject(id) {
      const s = await catalog.getSubject(id);
      return s ? { id: s.id, name: s.name, examOnly: s.examOnly } : null;
    },
    async getCollection(collectionId) {
      const c = await catalog.getCollection(collectionId);
      return c ? { id: c.id, subjectId: c.subjectId } : null;
    },
  };
}
