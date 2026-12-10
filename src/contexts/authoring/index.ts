// authoring 컨텍스트 공개 API (사용자 생성: 변형 문항·업로드 생성·공개 요청). 다른 컨텍스트와 src/app, scripts 는 이 파일만 import 한다.
export type { UserJobKind, UserJobStatus } from "./domain/job";
export { USER_JOB_KINDS, USER_JOB_STATUSES, isUserJobKind } from "./domain/job";
export type { AuthoringModels, UserJobInput } from "./application/ports";

// 변형 요청·비용·접수 판단 순수 규칙 (조각 9)
export type { SourceQuestionMeta, VariantRequestItem, VariantRequestResult, NormalizedVariantRequest, VariantRequestErrorCode } from "./domain/variant-request";
export { validateVariantRequest, MAX_VARIANTS_PER_QUESTION, MAX_VARIANTS_PER_REQUEST } from "./domain/variant-request";
export type { ModelPrice, CostEstimate } from "./domain/cost";
export { estimateCost, TOKENS_PER_QUESTION, RETRY_MARGIN, RESERVE_FACTOR } from "./domain/cost";
export type { AdmissionInput, Admission, AdmissionCode } from "./domain/limits";
export { decideAdmission, DEFAULT_LIMITS } from "./domain/limits";
export type { AuthoringFailure } from "./domain/failure";
export type { GeneratedItem, GeneratedChoice } from "./domain/generated-item";
export { parseGenerated, GENERATED_LIMITS } from "./domain/generated-item";
export type { SafetyCode, SafetyResult } from "./domain/markdown-safety";
export { checkMarkdownSafety, checkItemSafety } from "./domain/markdown-safety";
export type { AssembleInput, AssembledQuestion } from "./application/assemble";
export { assembleVariant, passageBlock } from "./application/assemble";

// 판정·중복 (조각 11)
export type { JudgeResponse } from "./domain/judge-response";
export { parseJudgeResponse, JUDGE_NOTES_MAX } from "./domain/judge-response";
export type { Verdict, VerdictCode, VerdictInput } from "./domain/verdict";
export { decideVerdict, verdictMessage, VERDICT_CODES } from "./domain/verdict";
export type { DuplicateCode, DuplicateResult } from "./application/variant-dedupe";
export { isDuplicateVariant } from "./application/variant-dedupe";

// 포트 (조각 12)
export type {
  AuthoringDeps, AuthoringLimits, Clock, GenerationPort, JudgePort, ModelFailure, ModelResult, JobRepo, PersonalCatalogPort, QuestionReadPort, EvidencePort, RecordPort, NotifierPort,
  EvidenceChunk, TokenUsage, ModelCall, SourceQuestion, AdmitInput, AdmitResult, CostRecordInput, JobItemInput, JobView, PersonalQuestionInput, PersonalQuestionsInput, PersonalQuestionsResult,
} from "./application/ports";
export { toPersonalQuestionInput } from "./application/personal-input";

// 민감정보 마스킹 (조각 28)
export type { MaskKind, MaskCounts, MaskResult } from "./domain/masking";
export { maskSensitive, maskNotice, MASK_TOKENS } from "./domain/masking";

// 생성 지침 검증·난이도 분포·개념 배분 (조각 33)
export type { AuthoringBrief, BriefInput, BriefResult, BriefErrorCode, DifficultyLevel, DifficultyCells, DifficultyMix, ConceptTarget, ConceptAllocation } from "./domain/brief";
export { validateBrief, normalizeMix, apportion, distributeDifficulty, allocateConcepts, BRIEF_LIMITS, DEFAULT_DIFFICULTY_MIX, DIFFICULTY_LEVEL_LABEL, hasHiddenChars, visibleLength } from "./domain/brief";

// 변형 만들기 use case (조각 15)
export type { CreateVariantsInput, CreateVariantsOutput, CreateVariantsResult, VariantSlotResult, VariantFailureCode } from "./application/create-variants";
export { createVariants, estimateVariantCost, VARIANT_BUDGET_MS, VARIANT_PROMPT_VERSION } from "./application/create-variants";

// 공개 요청·승인 (조각 21)
export type { PublishCheck, PublishCheckItem, PublishBlock } from "./domain/publish-rules";
export { checkPublishable, isPassageItem, hasSourceQuote } from "./domain/publish-rules";
export type { PublishDeps, PublishRequest, PublishStatus, PublishQuestion, PublishReview, PublishRequestRepo, PublishSetReader, PublishApprovalPort } from "./application/ports";
export type { ApprovePublishInput, ApprovePublishOutput } from "./application/publish";
export { requestPublish, approvePublish, rejectPublish, withdrawPublish, listPendingPublish, previewPublish, PUBLISH_TITLE_MAX, PUBLISH_REASON_MAX } from "./application/publish";

// 업로드 입구 (조각 31)
export type { SafeExtractPort, ExtractedText, ExtractedTextSink, UploadIntakeDeps, UploadIntakeCode, UploadIntakeResult } from "./application/upload-intake";
export { intakeUpload } from "./application/upload-intake";
export { parseContentLength, bodyCeiling } from "./domain/upload-limits";
