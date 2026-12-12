/** Catalog 도메인 타입 (PRD-04 §4). DB 행이 아니라 camelCase 엔티티 */
export type Visibility = "public" | "restricted" | "personal";
export type CollectionScope = "shared" | "private";

export type Subject = { id: string; name: string; visibility: Visibility; createdAt: string; /** 개인 과목의 소유자(그 외 null) */ ownerId?: string | null; /** 모의고사 전용: 회차(세트)로만 응시, 일반 퀴즈 거부 */ examOnly: boolean; /** 대분류 (없으면 화면에서 "기타") */ categoryId?: string | null; /** 화면용 짧은 이름 (없으면 name) */ shortName?: string | null };

export type Unit = {
  id: string;
  subjectId: string;
  parentId: string | null;
  no: number | null;
  title: string;
  sort: number;
  /** 시작 화면 배지 1~5 */
  priority: number | null;
};

/** 선지. 해설은 선지 객체에 붙어 함께 이동한다 (C2) */
export type Choice = { ord: number; text: string; explanation: string | null };

export type Difficulty = "easy" | "medium" | "hard" | "very_hard";

/**
 * 본문 형식 (D-022). 질문·선지·해설 모두에 적용된다.
 * markdown: GFM 표·목록·굵게, 코드 울타리, $$수식$$, mermaid 로 그린다 (기본). plain: 글자 그대로 (C8)
 */
export type QuestionFormat = "markdown" | "plain";
export const QUESTION_FORMATS: readonly QuestionFormat[] = ["markdown", "plain"];
export const DEFAULT_QUESTION_FORMAT: QuestionFormat = "markdown";

export type Question = {
  id: string;
  subjectId: string;
  unitId: string | null;
  setId: string | null;
  ord: number;
  prompt: string;
  choices: Choice[];
  correctChoice: number | null;
  explanation: string | null;
  hint: string | null;
  topic: string | null;
  difficulty: string | null;
  trapTypes: string[];
  tags: string[];
  points: number | null;
  needsReview: boolean;
  unitConfidence: number | null;
  sourceQuote: string | null;
  sourcePage: number | null;
  /** 본문 형식 (C8, 기본 markdown) */
  format: QuestionFormat;
};

export type QuestionSet = {
  id: string;
  subjectId: string;
  title: string;
  sourceFilename: string | null;
  createdBy: string | null;
  createdAt: string;
  questionCount?: number;
};

export type Collection = {
  id: string;
  subjectId: string;
  parentId: string | null;
  title: string;
  sort: number;
  scope: CollectionScope;
  createdBy: string;
};

/** 퀴즈 범위 → 문항 id 목록으로 바꿀 때 쓰는 범위 */
export type QuestionScope =
  | { kind: "subject"; subjectId: string }
  | { kind: "units"; subjectId: string; unitIds: string[] }
  | { kind: "set"; setId: string }
  | { kind: "collection"; collectionId: string }
  | { kind: "ids"; ids: string[] };
