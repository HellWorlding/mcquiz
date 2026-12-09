// catalog 서버 진입점: 인프라 조립(make*Deps/Api)·세션. 서버 컴포넌트·액션·로더·스크립트만 import 한다. 클라이언트 컴포넌트("use client")에서는 금지.
export { makeCatalogDeps, makeCatalogApi, type CatalogExtra } from "./infrastructure/make-deps";
export { openAiParser, type UnitExcerptProvider } from "./infrastructure/openai";
export { extractText } from "./infrastructure/text-extract";
export { remarkProbe } from "./infrastructure/markdown-probe";
// 개인 과목 쓰기(사용자 세션 전용, D-039). authoring 의 PersonalCatalogPort 가 이것을 쓴다
export { personalCatalog, type PersonalCatalog, type PersonalItem, type PersonalAddInput, type PersonalAddResult } from "./infrastructure/supabase/personal.repo";
