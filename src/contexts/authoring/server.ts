// authoring 서버 진입점: 인프라 조립. 서버 컴포넌트·액션·로더·스크립트만 import 한다. 클라이언트 컴포넌트에서는 금지.
export { makeAuthoringDeps, makePublishDeps, authoringModels } from "./infrastructure/make-deps";
export { openaiGeneration } from "./infrastructure/openai-generation";
export { openaiJudge } from "./infrastructure/openai-judge";
export type { OpenAIAdapterOptions } from "./infrastructure/openai-client";
export { PROMPT_VERSION } from "./infrastructure/openai-prompts";
export { makeVariantDeps, type VariantExtra } from "./infrastructure/make-deps";
export { MODEL_PRICES, priceOf, resolvePrices, type ModelPriceEntry } from "./infrastructure/model-prices";
export { uploadHandler } from "./infrastructure/upload-handler";
