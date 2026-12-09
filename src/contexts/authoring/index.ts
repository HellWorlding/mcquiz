// authoring 컨텍스트 공개 API (사용자 생성: 변형 문항·업로드 생성·공개 요청). 다른 컨텍스트와 src/app, scripts 는 이 파일만 import 한다.
export type { UserJobKind, UserJobStatus } from "./domain/job";
export { USER_JOB_KINDS, USER_JOB_STATUSES, isUserJobKind } from "./domain/job";
export type { AuthoringDeps, AuthoringModels, UserJobInput } from "./application/ports";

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
