/** Catalog 도메인 타입 (PRD-04 §4). DB 행이 아니라 camelCase 엔티티 */
export type Visibility = "public" | "restricted" | "personal";
export type CollectionScope = "shared" | "private";

export type Subject = { id: string; name: string; visibility: Visibility; createdAt: string; /** 개인 과목의 소유자(그 외 null) */ ownerId?: string | null; /** 모의고사 전용: 회차(세트)로만 응시, 일반 퀴즈 거부 */ examOnly: boolean; /** 대분류 (없으면 화면에서 "기타") */ categoryId?: string | null; /** 화면용 짧은 이름 (없으면 name) */ shortName?: string | null; /** 주소 키워드 (아직 안 채웠으면 null) */ slug?: string | null };

export type Unit = {
  id: string;
  subjectId: string;
  parentId: string | null;
  no: number | null;
  title: string;
  sort: number;
  /** 시작 화면 배지 1~5 */
  priority: number | null;
  /** 주소 키워드 (아직 안 채웠으면 null) */
  slug?: string | null;
};

/**
 * 선지. 해설·정답 표시는 선지 객체에 붙어 함께 이동한다 (C2, MA19).
 * isCorrect: 정답 선지면 true (choices.is_correct). DB 에서 읽은 선지에는 늘 있고, 반입 초안처럼 아직 정하지 않은 곳에서는 없다
 */
export type Choice = { ord: number; text: string; explanation: string | null; isCorrect?: boolean };

export type Difficulty = "easy" | "medium" | "hard" | "very_hard";

/**
 * 본문 형식 (D-022). 질문·선지·해설 모두에 적용된다.
 * markdown: GFM 표·목록·굵게, 코드 울타리, $$수식$$, mermaid 로 그린다 (기본). plain: 글자 그대로 (C8)
 */
export type QuestionFormat = "markdown" | "plain";
export const QUESTION_FORMATS: readonly QuestionFormat[] = ["markdown", "plain"];
export const DEFAULT_QUESTION_FORMAT: QuestionFormat = "markdown";

/** 문항 구분: normal = 세트에 든 보통 문항, check = 레슨 끝의 개념 확인 문항 (세트 없음) */
export type QuestionKind = "normal" | "check";

export type Question = {
  id: string;
  subjectId: string;
  unitId: string | null;
  /** 개념 확인 문항은 세트가 없다 (null) */
  setId: string | null;
  kind: QuestionKind;
  /** 개념 확인 문항이 붙은 레슨. 레슨에서 떼어 냈거나 보통 문항이면 null */
  lessonId: string | null;
  ord: number;
  prompt: string;
  choices: Choice[];
  /** 전환 기간 호환값: 정답 선지가 1개면 그 ord, 아니면 null (MA9). 정답의 원본은 choices[].isCorrect */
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

/**
 * 퀴즈 범위 → 문항 id 목록으로 바꿀 때 쓰는 범위.
 * includeCheck: 개념 확인 문항도 넣는다 (기본은 뺀다 — "개념 확인 포함" 거름망). 세트에는 개념 확인 문항이 없다
 */
export type QuestionScope =
  | { kind: "subject"; subjectId: string; includeCheck?: boolean }
  | { kind: "units"; subjectId: string; unitIds: string[]; includeCheck?: boolean }
  | { kind: "set"; setId: string }
  | { kind: "collection"; collectionId: string; includeCheck?: boolean }
  | { kind: "ids"; ids: string[] };

/** 문제지 인쇄용으로 읽는 최소 열: 질문·선지·정답·해설만 (D-052). 선지 해설은 선지 객체에 붙어 있다 */
export type PrintQuestion = {
  id: string;
  unitId: string | null;
  prompt: string;
  format: QuestionFormat;
  choices: Choice[];
  /** 전환 기간 호환값 (MA9). 정답의 원본은 choices[].isCorrect */
  correctChoice: number | null;
  explanation: string | null;
};
