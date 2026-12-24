import type { QuestionFormat } from "../types";

/** 단원 신뢰도가 이 값보다 낮으면 "단원 확인 필요" (클라이언트에서도 쓰므로 여기 둔다) */
export const LOW_CONFIDENCE = 0.4;

export type ParsedChoice = { text: string; explanation: string | null };

/**
 * 덮어쓰기 때 "보낸 것만 바꾸는" 선택 열 (D-023 후속). 파일이 이 열을 적지 않았으면(given 에 없고 값도 비었으면)
 * 기존 문항의 값을 그대로 둔다. given 이 없으면(시험지 텍스트·AI 파서) 예전처럼 모두 적은 것으로 본다.
 */
export const OPTIONAL_FIELDS = ["hint", "topic", "tags", "trapTypes", "sourceQuote", "sourcePage", "points", "difficulty"] as const;
export type OptionalField = (typeof OPTIONAL_FIELDS)[number];

export type ParsedQuestion = {
  /** 원문 문항 번호 */
  no: number | null;
  prompt: string;
  choices: ParsedChoice[];
  /** 정답 선지 번호 목록 (1부터). 2개 이상이면 복수 정답, 빈 목록이면 정답 없음 */
  correct: number[];
  /** 파일이 적은 정답 수 대조값 (문서 `정답수 n`, JSON answer_count). 저장 전 검사가 정답 수와 맞춘다 */
  answerCount?: number;
  /** 파일 읽기에서 정해진 이 문항의 오류 (검증에서 거부된다) */
  errors?: string[];
  /** 문항 전체 해설 (선지별 해설과 별도) */
  explanation: string | null;
  hint: string | null;
  tags: string[];
  /** 세부 주제 (단원보다 세밀) */
  topic: string | null;
  difficulty: "easy" | "medium" | "hard" | "very_hard" | null;
  /** 오답 선지에 쓴 함정 유형 코드 */
  trapTypes: string[];
  /** 정답 근거가 된 원문 문장 */
  sourceQuote: string | null;
  /** 근거 책 쪽수 */
  sourcePage: number | null;
  /** 파일에 적힌 주제 이름 (없으면 업로드 화면에서 고른 주제) */
  subjectName: string | null;
  /** 파일에 적힌 단원 경로 (예: ["콜로케이션", "파트3"]). 없으면 unit_no / 자동 분류 */
  unitPath: string[] | null;
  /** 원문에 표시된 단원 번호 (예: [26강] → 26) */
  unitHint: number | null;
  points: number | null;
  /** 파일(JSON)의 needs_review. 저장 때 정답이 없으면 이 값과 상관없이 검토 필요 (M6) */
  needsReview?: boolean;
  /** 파일(JSON)의 format (C8). 없으면 undefined — 새 문항은 markdown, 덮어쓰기는 기존 값 유지 */
  format?: QuestionFormat;
  /** 파일이 적은 선택 열 (JSON 의 키, 문서의 메타 항목). 없으면 모두 적은 것으로 본다 */
  given?: OptionalField[];
  warnings: string[];
};

export type ParseResult = {
  questions: ParsedQuestion[];
  warnings: string[];
  /** 어떤 파서가 처리했는지 */
  format: "json" | "text" | "markdown" | "ai" | "none";
  /** 파일 수준 제목 (Claude 퀴즈 형식의 title 등) */
  title?: string | null;
  /** 읽기를 멈춘 문서 오류 (예: 문항 상한 초과). 있으면 questions 는 비어 있고 AI 파서로 넘기지 않는다 */
  error?: string;
};

/** 미리보기 화면에서 편집되는 문항 (단원 배정 결과 포함) */
export type PreviewQuestion = ParsedQuestion & {
  key: string;
  /** 파일의 subject 로 정해진 주제 (없으면 화면에서 고른 주제) */
  subjectId?: string | null;
  unitId: string | null;
  unitConfidence: number | null;
  unitCandidates: { unitId: string; score: number }[];
};

export function emptyQuestion(no: number | null = null): ParsedQuestion {
  return {
    no,
    prompt: "",
    choices: [],
    correct: [],
    explanation: null,
    hint: null,
    tags: [],
    topic: null,
    difficulty: null,
    trapTypes: [],
    sourceQuote: null,
    sourcePage: null,
    subjectName: null,
    unitPath: null,
    unitHint: null,
    points: null,
    warnings: [],
  };
}
