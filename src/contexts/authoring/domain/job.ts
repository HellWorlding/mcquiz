/**
 * 사용자 생성(authoring) 도메인 — 골격. 규칙은 PRD-authoring 11b 조각 9~11 에서 채운다.
 * 작업 종류: variant(틀린 문제로 변형 문항) · upload(파일+지침으로 생성). 공개는 승인된 뒤에만(UG4).
 */
export const USER_JOB_KINDS = ["variant", "upload"] as const;
export type UserJobKind = (typeof USER_JOB_KINDS)[number];

export const USER_JOB_STATUSES = ["queued", "running", "done", "failed", "cancelled"] as const;
export type UserJobStatus = (typeof USER_JOB_STATUSES)[number];

export function isUserJobKind(v: unknown): v is UserJobKind {
  return typeof v === "string" && (USER_JOB_KINDS as readonly string[]).includes(v);
}
