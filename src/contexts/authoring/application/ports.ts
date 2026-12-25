import type { CurrentUser } from "@/contexts/access";
import type { Result } from "@/shared/result";
import type { ModelPrice } from "../domain/cost";
import type { AuthoringFailure } from "../domain/failure";
import type { GeneratedItem } from "../domain/generated-item";
import type { UserJobKind, UserJobStatus } from "../domain/job";
import type { AdmissionCode, DEFAULT_LIMITS } from "../domain/limits";

/** 사용자 생성 use case 가 보는 포트. 구현(어댑터)은 infrastructure, 테스트는 fakes.test-util.ts 의 가짜 */

/** 모델 이름 설정: 생성과 검증은 서로 다른 모델이어야 한다(AU50 — 같으면 관리자에게만 경고) */
export type AuthoringModels = { generate: string; judge: string };

export type UserJobInput = { kind: UserJobKind };

/** 모델에 넘기는 근거 조각 (knowledge 근거를 어댑터가 이 모양으로 줄인다) */
export type EvidenceChunk = { chunkId: string; heading?: string; content: string };
/** inputTokens 는 캐시된 토큰을 포함한 전체 입력. cachedInputTokens 는 그중 캐시 적중분(모르면 없음) */
export type TokenUsage = { inputTokens: number; outputTokens: number; cachedInputTokens?: number };
/** 모델 호출 결과. raw 는 검증 전 JSON — use case 가 parseGenerated / parseJudgeResponse 에 넣는다 */
export type ModelCall = { raw: unknown; usage: TokenUsage };
/**
 * 모델 호출 실패. 응답은 받았지만 쓸 수 없었던 경우(거부·중단·빈 응답·JSON 오류, 판정 2단계 실패 등)
 * 이미 쓴 사용량을 usage 로 알린다(부분 합). 응답을 못 받은 실패(시간 초과·연결 오류)는 usage 가 없다.
 */
export type ModelFailure = { ok: false; error: string; usage?: TokenUsage };
export type ModelResult = { ok: true; data: ModelCall } | ModelFailure;

/** 원 문항 (읽기 포트가 돌려주는 모양). 읽기 가능한 문항만 온다 */
export type SourceQuestion = {
  id: string;
  subjectId: string;
  subjectName: string;
  prompt: string;
  choices: { text: string; explanation?: string }[];
  correctIndex: number;
  explanation?: string;
  difficulty?: 1 | 2 | 3 | 4;
  unitPath?: string[];
  /** 지문형 여부와 저장된 지문 본문 */
  passage: boolean;
  /** 이미 개인 과목의 문항이면 true (개인 문항은 변형 원본이 될 수 없다: catalog base_is_personal) */
  isPersonal?: boolean;
  passageText?: string | null;
};

/** 생성 포트 — 모델 호출 어댑터. 실패(네트워크·시간 초과·모델 거부)는 err */
export interface GenerationPort {
  generateVariants(input: {
    parent: {
      prompt: string;
      choices: { text: string; explanation?: string }[];
      correctIndex: number;
      explanation?: string;
      difficulty?: number;
      unitPath?: string[];
      subjectName: string;
      /** 지문형 원 문항의 지문 본문 (모델이 지문을 보고 만든다) */
      passageText?: string | null;
    };
    count: number;
    evidence: EvidenceChunk[];
    promptVersion: string;
    model: string;
    /** 이 호출에 쓸 수 있는 최대 시간(ms, 재시도 포함). 어댑터는 이것을 넘기지 않는다 */
    timeoutMs?: number;
  }): Promise<ModelResult>;
}

/**
 * 검증 포트. 정답을 가린 채 모델에 넘기는 것(정답·해설 제거, 선지 순서 유지)은 use case 가 아니라 어댑터 몫이다.
 * use case 는 GeneratedItem 전체를 넘기고, 어댑터가 정답을 빼서 프롬프트를 만든다.
 */
export interface JudgePort {
  judge(input: { item: GeneratedItem; evidence: EvidenceChunk[]; promptVersion: string; model: string; passage?: string; timeoutMs?: number }): Promise<ModelResult>;
}

export type AdmitInput = {
  owner: string;
  kind: UserJobKind;
  idempotencyKey: string;
  params: unknown;
  genModel: string;
  judgeModel: string;
  promptVersion: string;
  estimatedUsd: number;
  maxUsd: number;
  subjectId?: string;
};
export type AdmitResult = { jobId: string; status: UserJobStatus; reused: boolean };
export type CostRecordInput = {
  step: "generate" | "judge";
  attempt: number;
  seq: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
  unitInputUsdPer1M: number;
  unitOutputUsdPer1M: number;
};
export type JobItemInput = {
  slot: number;
  parentQuestionId?: string;
  questionId?: string;
  verdict: "pass" | "fail";
  reasonCode?: string;
  attempt: number;
};
export type JobView = {
  id: string;
  kind: UserJobKind;
  status: UserJobStatus;
  errorCode: string | null;
  estimatedUsd: number;
  /** final 비용 누적(USD) */
  spentUsd: number;
  createdAt: string;
  /** 생성물이 들어갈 개인 과목(접수 때는 없을 수 있다) */
  subjectId?: string;
  items: (JobItemInput & { id?: string })[];
};

/**
 * 작업 저장소. admit·start·recordCost·finish·addItems 는 service_role(adminDb)로 호출하고 owner 를 명시한다(D-039·D-042).
 * listMine·getMine 은 owner 로 걸러 읽는다(어댑터는 세션 읽기 또는 service_role + owner 조건).
 * admit 의 한도 거부는 err 가 아니라 AuthoringFailure(code)로 돌려준다. 같은 idempotencyKey 는 reused:true.
 */
export interface JobRepo {
  admit(input: AdmitInput): Promise<{ ok: true; data: AdmitResult } | AuthoringFailure<AdmissionCode>>;
  start(owner: string, jobId: string): Promise<Result<void>>;
  /** 반환: 이번 호출 금액(USD, authoring.record_cost 와 같다). 같은 (step, attempt, seq) 는 기존 금액(멱등), 마감된 작업의 새 키는 err("job_finished"). 누적은 getMine 에서 */
  recordCost(owner: string, jobId: string, cost: CostRecordInput): Promise<Result<number>>;
  finish(owner: string, jobId: string, status: UserJobStatus, errorCode?: string): Promise<Result<void>>;
  addItems(jobId: string, items: JobItemInput[]): Promise<Result<void>>;
  listMine(owner: string, limit: number): Promise<Result<JobView[]>>;
  getMine(owner: string, jobId: string): Promise<Result<JobView | null>>;
}

/**
 * catalog.add_personal_questions 의 p_items 한 건 모양(어댑터가 parentQuestionId → parent_question_id 로만 바꿔 jsonb 로 보낸다).
 * AssembledQuestion 에서는 use case 가 toPersonalQuestionInput() 으로 변환한다
 */
export type PersonalQuestionInput = {
  prompt: string;
  choices: { text: string; explanation?: string }[];
  /** 1부터 */
  correct: number;
  explanation?: string;
  hint?: string;
  /** 1~4 정수 */
  difficulty: 1 | 2 | 3 | 4;
  tags?: string[];
  format?: "markdown" | "plain";
  parentQuestionId?: string;
};

export type PersonalQuestionsInput = {
  subjectId: string;
  setTitle: string;
  unitPath: string[];
  items: PersonalQuestionInput[];
};
export type PersonalQuestionsResult = {
  setId: string;
  inserted: string[];
  skipped: { index: number; reason: string; field?: string }[];
};

/** catalog 개인 과목 포트 — 사용자 세션으로 호출(RLS·소유 확인은 DB 함수가 한다) */
export interface PersonalCatalogPort {
  ensurePersonalSubject(baseSubjectId: string): Promise<Result<string>>;
  addPersonalQuestions(input: PersonalQuestionsInput): Promise<Result<PersonalQuestionsResult>>;
  /** 풀이 기록이 없는 문항만 지운다. 반환: 지운 수 */
  deleteUnrecorded(questionIds: string[]): Promise<Result<number>>;
}

/** catalog 읽기 포트 — 사용자 세션. 읽을 수 없는 문항은 결과에서 빠진다 */
export interface QuestionReadPort {
  getQuestions(ids: string[]): Promise<Result<SourceQuestion[]>>;
  /** 중복 판정용: 정규화 전 질문문 */
  promptsInSubject(subjectId: string): Promise<Result<string[]>>;
}

/** knowledge 근거 포트 — knowledge 의 searchSources/근거를 어댑터가 재사용한다 */
export interface EvidencePort {
  evidenceFor(question: SourceQuestion, limit: number): Promise<Result<EvidenceChunk[]>>;
}

/** learning 기록 포트 — hasRecords(조각 #62)를 감싼다 */
export interface RecordPort {
  hasRecords(questionIds: string[]): Promise<Result<Record<string, boolean>>>;
}

/** 공개 요청 알림. 실패는 삼킨다(본 작업에 영향 없음). ownerIdHash 는 사용자 id 의 해시. title 은 use case 가 80자 이하로 치환·자른 값이다(어댑터는 그대로 보낸다) */
export interface NotifierPort {
  publishRequested(payload: { setId: string; ownerIdHash: string; title: string }): Promise<void>;
}

/** ---- 공개 요청 (조각 21) ---- */
export type PublishStatus = "pending" | "approved" | "rejected" | "withdrawn";
export type PublishRequest = {
  id: string;
  setId: string;
  ownerId: string;
  status: PublishStatus;
  requestedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reason: string | null;
  publishedSetId: string | null;
  /** 요청 시점 세트 내용 해시(스냅샷) */
  contentHash: string | null;
};
/** 공개 대상 문항 값. 선지는 ord 순 */
export type PublishQuestion = {
  prompt: string;
  choices: { text: string; explanation?: string }[];
  /** 정답 선지 위치 목록 (1부터, 오름차순). 복수 정답이면 여럿, 빈 목록 = 정답 없음 (선지의 정답 표시 is_correct 로 계산) */
  correct: number[];
  explanation?: string;
  hint?: string;
  difficulty?: 1 | 2 | 3 | 4;
  tags: string[];
  sourceQuote?: string | null;
};
export type PublishReview = { status: "approved" | "rejected"; reviewerId: string; reviewedAt: string; reason: string | null; publishedSetId: string | null };

/** 공개 요청 저장소 (authoring.publish_requests, 세션 클라이언트 + RLS). create 실패 사유 코드: pending_limit(대기 5건 초과) · already_pending(같은 세트 대기 중) · not_owner */
export interface PublishRequestRepo {
  create(setId: string, ownerId: string): Promise<Result<PublishRequest>>;
  get(id: string): Promise<Result<PublishRequest | null>>;
  /** 관리자: 대기 요청 목록 */
  listPending(): Promise<Result<PublishRequest[]>>;
  /** 소유자 철회. 바뀐 행이 있으면 true */
  withdraw(id: string, ownerId: string): Promise<Result<boolean>>;
  /** 관리자 검토(대기 → 승인/반려 한 번). 바뀐 행이 없으면 false */
  review(id: string, review: PublishReview): Promise<Result<boolean>>;
}

/** 세트 읽기: 소유자는 자기 세트(RLS), 관리자는 대기 요청 미리보기 함수(UG3)로만 본다 */
export interface PublishSetReader {
  ownSet(setId: string): Promise<Result<{ title: string; questions: PublishQuestion[] } | null>>;
  /** 대기 요청의 세트 문항과 요청 시점 내용 해시. 대기가 아니거나 관리자가 아니면 빈 배열 */
  pendingPreview(requestId: string): Promise<Result<{ contentHash: string | null; questions: PublishQuestion[] }>>;
}

/**
 * 승인 (관리자 세션). DB 함수 authoring.approve_publish_request 하나가 재검사·중복 보류(정규화 질문문)·단원·apply_import(새 문항만, sourceFilename 비움, UG4·UG6)·
 * 요청 승인 기록을 한 트랜잭션으로 한다. 실패 코드(err 메시지): admin_only · already_reviewed · request_not_found · subject_not_found · subject_personal ·
 * subject_exam_only · content_changed(미리보기 해시 ≠ 현재 세트) · passage_set · source_quote_set · all_held · empty_set · invalid_title · invalid_unit_path · invalid_memo
 */
export interface PublishApprovalPort {
  approve(input: { requestId: string; subjectId: string; unitPath: string[]; title: string; contentHash: string; memo: string | null }): Promise<Result<{ publishedSetId: string; inserted: number; held: number }>>;
}

export type PublishDeps = {
  user: CurrentUser | null;
  clock: Clock;
  requests: PublishRequestRepo;
  sets: PublishSetReader;
  approval: PublishApprovalPort;
  notifier: NotifierPort;
};

export interface Clock {
  now(): Date;
}

export type AuthoringLimits = { [K in keyof typeof DEFAULT_LIMITS]: number };

export type AuthoringDeps = {
  user: CurrentUser | null;
  models: AuthoringModels;
  prices: { generate: ModelPrice; judge: ModelPrice };
  clock: Clock;
  generation: GenerationPort;
  judge: JudgePort;
  jobs: JobRepo;
  personal: PersonalCatalogPort;
  questions: QuestionReadPort;
  evidence: EvidencePort;
  records: RecordPort;
  notifier: NotifierPort;
};
