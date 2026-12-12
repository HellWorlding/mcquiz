import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { sessionDb } from "@/shared/db/server";
import { makeContentDeps } from "../infrastructure/make-deps";
import { makeContentHandlers } from "./content-handler";

/** 세션(쿠키) 사용자 + RLS 클라이언트로 deps 를 만든다. 단원 목록은 catalog 공개 API 로 읽는다 */
async function sessionContentDeps() {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  const catalog = makeCatalogApi(db, user, { ai: null });
  return makeContentDeps(db, user, { listUnits: (subjectId) => catalog.listUnits(subjectId) });
}

export const { importHandler: handleContentImport, exportHandler: handleContentExport } = makeContentHandlers({ getDeps: sessionContentDeps });
