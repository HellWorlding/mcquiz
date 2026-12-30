import type { Result } from "@/shared/result";
import type { OptionalField } from "../domain/import/types";
import type { AuthUser } from "@/contexts/access";
import type { Choice, Collection, CollectionScope, PrintQuestion, Question, QuestionFormat, QuestionSet, Subject, Unit, Visibility } from "../domain/types";
import type { Category, ModeOverviewRow } from "../domain/category";
import type { AddressedSubject } from "../domain/address";
import type { ParsedQuestion, ParseResult } from "../domain/import/types";
import type { UnitCandidate } from "../domain/import/classify";

export type SubjectRepo = {
  /** publicOnly: 게스트(service role 로 읽을 때)는 공개 과목만 */
  list(opts: { publicOnly: boolean }): Promise<Subject[]>;
  byId(id: string, opts: { publicOnly: boolean }): Promise<Subject | null>;
  byName(name: string): Promise<Subject | null>;
  create(name: string, visibility: Visibility): Promise<Subject>;
  setVisibility(id: string, visibility: Visibility): Promise<void>;
  setExamOnly(id: string, on: boolean): Promise<void>;
  /** 대분류 배정 (null 이면 떼기). 관리자만 — RLS 가 거른다 */
  setCategory(id: string, categoryId: string | null): Promise<void>;
  /** 짧은 이름 (null 이면 지우기) */
  setShortName(id: string, shortName: string | null): Promise<void>;
  /**
   * 과목별 보통 문항 수 한 번 (catalog.question_counts_by_subject). 읽을 수 있는 과목만 RLS 가 남긴다.
   * 문항이 없는 과목은 행이 없다. 게스트(service role) 거르기는 use case 가 한다
   */
  questionCounts(): Promise<{ subjectId: string; n: number }[]>;
};

export type CategoryRepo = {
  /** 읽을 수 있는 과목이 든 대분류만 (관리자는 전부). sort·이름 순 */
  list(): Promise<Category[]>;
  create(name: string, sort: number): Promise<Category>;
  update(id: string, patch: Partial<Pick<Category, "name" | "sort">>): Promise<void>;
  /** 지우면 그 대분류의 과목은 대분류 없음이 된다 */
  delete(id: string): Promise<void>;
  /**
   * 홈·모드 목록 읽기 모델 한 번 (catalog.mode_overview). publicOnly(게스트)면 공개 과목만 돌려주는
   * catalog.guest_mode_overview 를 부른다 — 거르는 일은 SQL 이 한다.
   */
  overview(opts: { publicOnly: boolean }): Promise<ModeOverviewRow[]>;
};

/**
 * 키워드 주소 해석 (주소 2/4). 로그인은 세션 클라이언트(RLS), 게스트는 공개 과목만 다루는 정의자 함수로 구현한다 —
 * 읽을 수 없는 과목은 없는 것과 똑같이 null 이다(있는지 드러내지 않는다).
 */
export type AddressRepo = {
  /** 과목 칸(지금 키워드 또는 uuid) → 과목. 없거나 읽을 수 없으면 null. 게스트판은 옛 키워드까지 찾는다 */
  subject(segment: string): Promise<AddressedSubject | null>;
  /** 옛 키워드 → 항목 id (가장 최근 기록, 범위는 단원만: 부모 단원 id 또는 과목 id). 없거나 읽을 수 없으면 null */
  oldSlug(kind: "category" | "subject" | "unit", slug: string, scope: string | null): Promise<string | null>;
};

export type UnitInsert = { subjectId: string; parentId: string | null; title: string; no: number | null; sort: number };

export type UnitRepo = {
  list(subjectId: string): Promise<Unit[]>;
  byId(id: string): Promise<Unit | null>;
  insert(row: UnitInsert): Promise<Unit>;
  /** 이미 있는 (부모, no) 는 건너뛴다 */
  insertMany(rows: UnitInsert[]): Promise<void>;
  update(id: string, patch: Partial<Pick<Unit, "title" | "sort" | "priority">>): Promise<void>;
  delete(id: string): Promise<void>;
  /** 선택한 단원과 그 하위 단원 id (catalog.unit_subtree) */
  subtree(rootIds: string[]): Promise<string[]>;
  /** 단원별 문항 수. 단원 없는 문항은 null 키 */
  questionCounts(subjectId: string): Promise<{ unitId: string | null; n: number }[]>;
  /** Postgres 키워드 매칭 (catalog.classify_unit — knowledge.sources 를 SQL 안에서 읽는다) */
  classify(subjectId: string, tokens: string[]): Promise<UnitCandidate[]>;
};

export type QuestionPatch = Partial<Pick<Question, "prompt" | "unitId" | "unitConfidence" | "correctChoice" | "needsReview" | "explanation" | "hint" | "tags" | "format">>;
export type ChoicePatch = Partial<Pick<Choice, "text" | "explanation">>;

export type QuestionInsert = {
  subjectId: string;
  unitId: string | null;
  unitConfidence: number | null;
  prompt: string;
  choices: Choice[];
  /** 정답 선지 ord 목록 (빈 목록 = 정답 없음). 봉투에 correct_choices 로 그대로 싣는다 */
  correct: number[];
  explanation: string | null;
  hint: string | null;
  tags: string[];
  points: number | null;
  topic: string | null;
  difficulty: string | null;
  trapTypes: string[];
  sourceQuote: string | null;
  sourcePage: number | null;
  /** 저장할 검토 필요 값 (needsReviewOf 로 정한다 — 정답 없음이면 true) */
  needsReview: boolean;
  /** 본문 형식 (C8). 없으면 새 문항은 markdown, 덮어쓰기는 기존 값 유지 */
  format?: QuestionFormat;
  /** 덮어쓰기 때 기존 값을 그대로 둘 선택 열 (C10: 파일이 적지 않은 열). 새 문항에는 영향 없음 (빈 값) */
  keep?: OptionalField[];
};

/**
 * 반입 계획(planImport 결과)을 한 번에 적용하는 쓰기. 판정(검증·중복)은 application 에서 끝난 뒤다.
 * 구현은 원자적이어야 한다: 하나라도 실패하면 세트·문항·선지·덮어쓰기가 하나도 남지 않는다 (M4).
 */
export type ImportWrite = {
  subjectId: string;
  /** 새 문항이 들어갈 세트. id 가 null 이면 새 문항이 있을 때만 새로 만든다 */
  set: { id: string | null; title: string; sourceFilename: string | null; createdBy: string | null };
  inserts: (QuestionInsert & { ord: number })[];
  /** 기존 문항 덮어쓰기 (선지 포함). 세트·번호는 바꾸지 않는다 */
  updates: { id: string; q: QuestionInsert }[];
};

/** setId: 새 세트(또는 지정한 세트), 새 문항이 없으면 첫 덮어쓴 문항의 세트, 둘 다 없으면 null */
export type ImportWriteResult = { setId: string | null; inserted: number; updated: number };

export type QuestionRepo = {
  /** 선지 포함, ord 순 정렬. 순서는 호출자가 맞춘다 */
  byIds(ids: string[]): Promise<Question[]>;
  idsBySet(setId: string): Promise<string[]>;
  /** 문제지 인쇄용: 필요한 열만(질문·선지·정답·해설). 순서는 호출자가 맞춘다 */
  printRowsByIds(ids: string[]): Promise<PrintQuestion[]>;
  /** 세트 순서 → 번호 순서로 정렬된 문항 (단원 범위) */
  /** includeCheck 가 아니면 개념 확인 문항(kind = check)은 뺀다 — idsInSubject·search 도 같다 */
  idsInUnits(subjectId: string, unitIds: string[], includeCheck?: boolean): Promise<{ id: string; unitId: string | null }[]>;
  idsInSubject(subjectId: string, includeCheck?: boolean): Promise<string[]>;
  /** 레슨에 붙은 개념 확인 문항(kind = check) id, 번호(ord)순. 읽기 권한은 RLS 가 정한다 */
  idsInLesson(lessonId: string): Promise<string[]>;
  search(subjectId: string, text: string, limit: number, includeCheck?: boolean): Promise<Pick<Question, "id" | "unitId" | "ord" | "prompt" | "topic">[]>;
  /** 과목의 보통 문항 중 질문문이 목록에 있는 것 (개념 확인 문항은 문항 반입의 중복·덮어쓰기 대상이 아니다) */
  findByPrompts(subjectId: string, prompts: string[]): Promise<{ id: string; unitId: string | null; prompt: string }[]>;
  /** 세트들에 든 문항의 (단원, 번호) */
  findBySets(setIds: string[]): Promise<{ id: string; unitId: string | null; ord: number }[]>;
  /** 과목의 첫 보통 문항 (출제 안내 예시용) */
  sampleOf(subjectId: string): Promise<Question | null>;
  update(id: string, patch: QuestionPatch): Promise<void>;
  updateChoice(questionId: string, ord: number, patch: ChoicePatch): Promise<void>;
  delete(id: string): Promise<void>;
  /** 반입 계획 적용 (세트 생성 + 새 문항 + 덮어쓰기, 한 트랜잭션). 실패하면 throw */
  applyImport(write: ImportWrite): Promise<ImportWriteResult>;
  /** 본문 점검용: 과목(null 이면 읽을 수 있는 전체)의 모든 문항 본문. 과목 → 세트 → 번호 순 */
  listBodies(subjectId: string | null): Promise<QuestionBodies[]>;
};

/** 본문 점검(auditMarkdown)이 읽는 문항 본문. 순서는 보장하지 않는다 (점검이 과목·세트·순번으로 정렬) */
export type QuestionBodies = Pick<Question, "id" | "subjectId" | "setId" | "ord" | "format" | "prompt" | "explanation" | "hint" | "choices">;

/**
 * 마크다운으로 그리면 글자가 달라지는지 (D-022). 구현은 화면 렌더러와 같은 설정의 마크다운 파서
 * (GFM, 단일 $ 는 수식 아님, 단일 ~ 는 취소선 아님, raw HTML 은 글자). changed 면 reasons 에 이유가 하나 이상
 */
export type MarkdownProbe = (text: string) => Promise<{ changed: boolean; reasons: string[] }>;

export type SetRepo = {
  /** 조회 오류는 빈 목록이 아니라 err 로 알린다 */
  list(subjectId: string): Promise<Result<QuestionSet[]>>;
  /** 모든 과목의 세트 (관리자 화면) */
  listAll(): Promise<QuestionSet[]>;
  byId(id: string): Promise<QuestionSet | null>;
  idsBySourceFilename(subjectId: string, filename: string): Promise<string[]>;
  delete(id: string): Promise<void>;
};

export type CollectionRepo = {
  list(subjectId: string): Promise<Collection[]>;
  byId(id: string): Promise<Collection | null>;
  /** 하위 묶음 계산용 — 읽을 수 있는 모든 묶음의 (id, parentId) */
  allRefs(): Promise<Pick<Collection, "id" | "parentId">[]>;
  /** 묶음들의 문항 id (added_at 순, 중복 포함). includeCheck 가 아니면 개념 확인 문항은 뺀다 */
  itemIds(collectionIds: string[], includeCheck?: boolean): Promise<string[]>;
  itemCounts(subjectId: string): Promise<Map<string, number>>;
  create(row: { subjectId: string; parentId: string | null; title: string; scope: CollectionScope; createdBy: string }): Promise<Collection>;
  rename(id: string, title: string): Promise<void>;
  delete(id: string): Promise<void>;
  addItems(collectionId: string, questionIds: string[]): Promise<void>;
  removeItem(collectionId: string, questionId: string): Promise<void>;
};

/** OpenAI 보조 (선택). 키가 없으면 deps.ai 는 null */
export type AiParser = {
  parseQuestions(text: string): Promise<ParseResult | null>;
  classifyUnit(input: { subjectId: string; units: Unit[]; question: ParsedQuestion; candidateUnitIds: string[] }): Promise<{ unitId: string; confidence: number } | null>;
};

/** 파일 → 텍스트 (pdf/html/txt). 반입 파일을 읽을 때 */
export type TextExtractor = (filename: string, bytes: Uint8Array) => Promise<string>;

export type CatalogDeps = {
  /** 토큰에서 읽은 로그인 사용자 (null = 게스트). 프로필을 기다리지 않는다 */
  user: AuthUser | null;
  /** 관리자 여부 (DB 프로필). 관리자 판단이 필요한 곳에서만 기다린다 — 과목 읽기는 프로필 조회를 기다리지 않는다 */
  isAdmin(): Promise<boolean>;
  subjects: SubjectRepo;
  categories: CategoryRepo;
  units: UnitRepo;
  questions: QuestionRepo;
  sets: SetRepo;
  collections: CollectionRepo;
  ai: AiParser | null;
  extractText: TextExtractor;
  /** 본문 점검용 마크다운 파서 어댑터 (선택 — 없으면 auditMarkdown 은 lint 경고만) */
  markdownProbe?: MarkdownProbe;
};
