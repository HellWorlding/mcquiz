import type { CurrentUser } from "@/contexts/access";
import type { Db } from "@/shared/db/types";
import { env } from "@/shared/env";
import type { AuthoringDeps, AuthoringModels } from "../application/ports";

export type AuthoringExtra = { now?: () => Date };

/** 골격: 세션 사용자와 시계만. 저장소·모델·알림 어댑터는 조각 13·14·22 에서 붙는다. db 는 그때 쓴다 */
export function makeAuthoringDeps(_db: Db, user: CurrentUser | null, extra: AuthoringExtra = {}): Pick<AuthoringDeps, "user" | "clock"> {
  return { user, clock: { now: extra.now ?? (() => new Date()) } };
}

/** 생성·검증 모델 이름. 따로 정하지 않으면 둘 다 기본 모델(같은 모델이면 AU50 경고 대상) */
export function authoringModels(): AuthoringModels {
  return { generate: env.openaiModelGenerate, judge: env.openaiModelJudge };
}
