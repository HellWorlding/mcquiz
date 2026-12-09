// authoring 컨텍스트 공개 API (사용자 생성: 변형 문항·업로드 생성·공개 요청). 다른 컨텍스트와 src/app, scripts 는 이 파일만 import 한다.
export type { UserJobKind, UserJobStatus } from "./domain/job";
export { USER_JOB_KINDS, USER_JOB_STATUSES, isUserJobKind } from "./domain/job";
export type { AuthoringDeps, AuthoringModels, UserJobInput } from "./application/ports";
export type { GeneratedItem, GeneratedChoice } from "./domain/generated-item";
export { parseGenerated, GENERATED_LIMITS } from "./domain/generated-item";
export type { SafetyCode, SafetyResult } from "./domain/markdown-safety";
export { checkMarkdownSafety, checkItemSafety } from "./domain/markdown-safety";
export type { AssembleInput, AssembledQuestion } from "./application/assemble";
export { assembleVariant, passageBlock } from "./application/assemble";
