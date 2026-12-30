import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { subjectAppPath } from "@/contexts/catalog";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { sessionDb } from "@/shared/db/server";
import { makeContentDeps } from "../infrastructure/make-deps";
import { makeContentHandlers } from "./content-handler";

/** 세션(쿠키) 사용자 + RLS 클라이언트로 만든 catalog 공개 API (단원 목록·과목 주소) */
async function sessionCatalog() {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  return { db, user, catalog: makeCatalogApi(db, user, { ai: null }) };
}

/** 세션(쿠키) 사용자 + RLS 클라이언트로 deps 를 만든다. 단원 목록은 catalog 공개 API 로 읽는다 */
async function sessionContentDeps() {
  const { db, user, catalog } = await sessionCatalog();
  return makeContentDeps(db, user, { listUnits: (subjectId) => catalog.listUnits(subjectId) });
}

export const { importHandler: handleContentImport, exportHandler: handleContentExport } = makeContentHandlers({
  getDeps: sessionContentDeps,
  // print_url 은 MCP export_content 와 같은 키워드 주소 (주소 2/4)
  subjectPath: async (mode, subjectId) => subjectAppPath((await sessionCatalog()).catalog, mode, subjectId),
});
