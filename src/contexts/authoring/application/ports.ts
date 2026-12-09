import type { CurrentUser } from "@/contexts/access";
import type { UserJobKind } from "../domain/job";

/** 사용자 생성 use case 가 보는 포트. 생성·검증 모델, 저장소, 알림은 조각 12 에서 채운다 */
export type AuthoringDeps = {
  user: CurrentUser | null;
  now: () => Date;
};

/** 모델 이름 설정: 생성과 검증은 서로 다른 모델이어야 한다(AU50 — 같으면 관리자에게만 경고) */
export type AuthoringModels = { generate: string; judge: string };

export type UserJobInput = { kind: UserJobKind };
