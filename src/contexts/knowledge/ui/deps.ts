import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { makeCurriculumApi } from "@/contexts/curriculum/server";
import { makeLearningApi } from "@/contexts/learning/server";
import { sessionDb } from "@/shared/db/server";
import type { KnowledgeDeps } from "../application/ports";
import { makeKnowledgeDeps } from "../infrastructure/make-deps";

/** 요청의 세션(RLS)으로 동작하는 knowledge deps. 서버 액션·페이지 로더 공용 */
export async function sessionKnowledgeDeps(): Promise<KnowledgeDeps> {
  return (await sessionKnowledgeWithCatalog()).deps;
}

/** deps 와 함께 Catalog 공개 API 도 돌려준다. 로더가 포트(QuestionRef)에 없는 문항 필드(format 등)를 그릴 때 쓴다 */
export async function sessionKnowledgeWithCatalog(): Promise<{ deps: KnowledgeDeps; catalog: ReturnType<typeof makeCatalogApi> }> {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  const catalog = makeCatalogApi(db, user);
  return { deps: makeKnowledgeDeps(db, user, { catalog, learning: makeLearningApi(db, user, { catalog }), curriculum: makeCurriculumApi(db, user) }), catalog };
}
