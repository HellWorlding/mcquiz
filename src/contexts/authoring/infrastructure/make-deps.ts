import type { CurrentUser } from "@/contexts/access";
import type { Db } from "@/shared/db/types";
import { env } from "@/shared/env";
import type { AuthoringDeps, AuthoringModels, GenerationPort, JudgePort } from "../application/ports";
import type { OpenAIAdapterOptions } from "./openai-client";
import { openaiGeneration } from "./openai-generation";
import { openaiJudge } from "./openai-judge";

export type AuthoringExtra = {
  now?: () => Date;
  generation?: GenerationPort;
  judge?: JudgePort;
  openai?: OpenAIAdapterOptions;
};

/** 세션 사용자·시계·모델 설정·OpenAI 어댑터 조립. 저장소·알림 어댑터는 조각 13·22 에서 붙는다 */
export function makeAuthoringDeps(
  _db: Db,
  user: CurrentUser | null,
  extra: AuthoringExtra = {},
): Pick<AuthoringDeps, "user" | "clock" | "models" | "generation" | "judge"> {
  return {
    user,
    clock: { now: extra.now ?? (() => new Date()) },
    models: authoringModels(),
    generation: extra.generation ?? openaiGeneration(extra.openai),
    judge: extra.judge ?? openaiJudge(extra.openai),
  };
}

/** 생성·검증 모델 이름. 따로 정하지 않으면 둘 다 기본 모델(같은 모델이면 AU50 경고 대상) */
export function authoringModels(): AuthoringModels {
  return { generate: env.openaiModelGenerate, judge: env.openaiModelJudge };
}
