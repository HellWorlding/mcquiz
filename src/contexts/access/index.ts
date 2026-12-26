// access 컨텍스트 공개 API. 다른 컨텍스트와 src/app, scripts 는 이 파일만 import 한다.
// src/proxy.ts 가 모든 요청마다 이 파일을 불러온다 — 순수하고 가벼운 것(도메인 함수·타입·deps 를 주입받는 use case)만 둔다. 인프라·세션은 server.ts 로.
export type { CurrentUser, UserId, SubjectId, Visibility } from "./domain/user";
export { canReadSubject } from "./domain/user";
export type { AccessDeps, Member, ProfileRepo, MembershipRepo } from "./application/ports";
export { listMembers, grantMember, revokeMember, listProfiles, setAdmin } from "./application/members";
export { isOtpType, safeNext, resolveNext, parseAuthHash, recoverDestination } from "./domain/auth-link";
export type { OtpType } from "./domain/auth-link";
export { userFromClaims, adminFlag, isPrefetchRequest, authCookieName, prefetchSessionState } from "./domain/auth-session";
export type { AuthUser } from "./domain/auth-session";
