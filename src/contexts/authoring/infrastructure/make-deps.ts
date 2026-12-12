import type { CurrentUser } from "@/contexts/access";
import { makeCatalogApi, personalCatalog } from "@/contexts/catalog/server";
import { makeKnowledgeApi } from "@/contexts/knowledge/server";
import { makeCurriculumApi } from "@/contexts/curriculum/server";
import { makeLearningApi } from "@/contexts/learning/server";
import { adminDb } from "@/shared/db/admin";
import type { Db } from "@/shared/db/types";
import { err, ok, type Result } from "@/shared/result";
import { env } from "@/shared/env";
import type { AuthoringDeps, AuthoringModels, GenerationPort, JudgePort, NotifierPort, PublishDeps } from "../application/ports";
import type { OpenAIAdapterOptions } from "./openai-client";
import { discordNotifier } from "./discord-notifier";
import { openaiGeneration } from "./openai-generation";
import { openaiJudge } from "./openai-judge";
import { resolvePrices } from "./model-prices";
import { jobRepo } from "./supabase/job.repo";
import { publishApproval, publishRequestRepo, publishSetReader } from "./supabase/publish.repo";
import { catalogQuestionReader, knowledgeEvidence, learningRecords, type CatalogReadApi, type KnowledgeEvidenceApi, type LearningRecordApi } from "./variant-adapters";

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
    approval: publishApproval(db),
    notifier: extra.notifier ?? discordNotifier(),
  };
}

export type VariantExtra = AuthoringExtra & {
  /** 테스트용 대체. 기본은 세션 클라이언트로 만든 각 컨텍스트 공개 API */
  catalog?: CatalogReadApi;
  knowledge?: KnowledgeEvidenceApi;
  learning?: LearningRecordApi;
  models?: AuthoringModels;
};

/**
 * 변형 만들기(createVariants)에 필요한 deps 전부. 화면(#90)의 sessionVariantDeps 가 이것을 부른다.
 * 모델 단가를 표에서 못 찾으면 err("price_unknown") — 가격을 모르면 접수 자체를 하지 않는다.
 */
export async function makeVariantDeps(db: Db, user: CurrentUser | null, extra: VariantExtra = {}): Promise<Result<AuthoringDeps>> {
  const models = extra.models ?? authoringModels();
  const prices = resolvePrices(models);
  if (!prices.ok) return err(prices.error);
  const catalog = makeCatalogApi(db, user);
  const knowledge = extra.knowledge ?? makeKnowledgeApi(db, user, { catalog, learning: makeLearningApi(db, user, { catalog }), curriculum: makeCurriculumApi(db, user) });
  const learning = extra.learning ?? makeLearningApi(db, user, { catalog });
  return ok({
    ...makeAuthoringDeps(db, user, extra),
    models,
    prices: prices.data,
    questions: catalogQuestionReader(extra.catalog ?? catalog),
    evidence: knowledgeEvidence(knowledge),
    records: learningRecords(learning),
  });
}
