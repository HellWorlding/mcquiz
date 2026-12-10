import type { CurrentUser } from "@/contexts/access";
import { personalCatalog } from "@/contexts/catalog/server";
import { adminDb } from "@/shared/db/admin";
import type { Db } from "@/shared/db/types";
import { env } from "@/shared/env";
import type { AuthoringDeps, AuthoringModels, GenerationPort, JudgePort, NotifierPort, PublishDeps } from "../application/ports";
import type { OpenAIAdapterOptions } from "./openai-client";
import { discordNotifier } from "./discord-notifier";
import { openaiGeneration } from "./openai-generation";
import { openaiJudge } from "./openai-judge";
import { jobRepo } from "./supabase/job.repo";
import { publicImport } from "./supabase/public-import";
import { publishRequestRepo, publishSetReader } from "./supabase/publish.repo";

export type AuthoringExtra = {
  now?: () => Date;
  /** service_role 클라이언트. 기본은 adminDb()(처음 쓸 때 만든다). 통합 테스트는 로컬 service 클라이언트를 넘긴다 */
  admin?: () => Db;
  generation?: GenerationPort;
  judge?: JudgePort;
  openai?: OpenAIAdapterOptions;
  notifier?: NotifierPort;
};

/**
 * db 는 사용자 세션 클라이언트(RLS). 작업 쓰기만 service_role 로 하고 소유자는 user.id 를 넘긴다(D-042).
 * 근거·기록·알림 어댑터는 조각 22 등에서 붙는다.
 */
export function makeAuthoringDeps(
  db: Db,
  user: CurrentUser | null,
  extra: AuthoringExtra = {},
): Pick<AuthoringDeps, "user" | "clock" | "models" | "generation" | "judge" | "jobs" | "personal" | "notifier"> {
  let admin: Db | null = null;
  const lazyAdmin = extra.admin ?? (() => (admin ??= adminDb()));
  return {
    user,
    clock: { now: extra.now ?? (() => new Date()) },
    models: authoringModels(),
    generation: extra.generation ?? openaiGeneration(extra.openai),
    judge: extra.judge ?? openaiJudge(extra.openai),
    jobs: jobRepo(db, lazyAdmin, user?.id ?? null),
    personal: personalCatalog(db),
    notifier: extra.notifier ?? discordNotifier(),
  };
}

/** 생성·검증 모델 이름. 따로 정하지 않으면 둘 다 기본 모델(같은 모델이면 AU50 경고 대상) */
export function authoringModels(): AuthoringModels {
  return { generate: env.openaiModelGenerate, judge: env.openaiModelJudge };
}

/** 공개 요청·승인 use case 의 deps (조각 21). db 는 사용자(소유자 또는 관리자) 세션 클라이언트 */
export function makePublishDeps(db: Db, user: CurrentUser | null, extra: Pick<AuthoringExtra, "now" | "notifier"> = {}): PublishDeps {
  return {
    user,
    clock: { now: extra.now ?? (() => new Date()) },
    requests: publishRequestRepo(db),
    sets: publishSetReader(db, user),
    importer: publicImport(db, user),
    notifier: extra.notifier ?? discordNotifier(),
  };
}
