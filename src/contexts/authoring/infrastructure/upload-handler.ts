import type { CurrentUser } from "@/contexts/access";
import { adminDb } from "@/shared/db/admin";
import type { Db } from "@/shared/db/types";
import { authoringModels } from "./make-deps";
import type { ExtractedTextSink, SafeExtractPort, UploadIntakeDeps } from "../application/upload-intake";
import { jobRepo } from "./supabase/job.repo";
import { handleUploadRequest } from "./upload-route";

/**
 * 업로드 입구 deps 조립. 사용자는 세션에서 얻은 값만 쓰고(요청 필드에서 소유자를 받지 않는다),
 * 접수·시작·마감은 service_role 로 하되 p_owner 에 세션 사용자 id 를 넘긴다(D-042, jobRepo).
 */
export function makeUploadIntakeDeps(
  db: Db,
  user: CurrentUser | null,
  parts: { extractor: SafeExtractPort; sink: ExtractedTextSink; admin?: () => Db; models?: UploadIntakeDeps["models"]; reserve?: UploadIntakeDeps["reserve"] },
): UploadIntakeDeps {
  let admin: Db | null = null;
  return {
    user: user ? { id: user.id } : null,
    models: parts.models ?? authoringModels(),
    jobs: jobRepo(db, parts.admin ?? (() => (admin ??= adminDb())), user?.id ?? null),
    extractor: parts.extractor,
    sink: parts.sink,
    reserve: parts.reserve ?? { estimatedUsd: 0.1, maxUsd: 0.3 },
    promptVersion: "upload-intake",
  };
}

/**
 * 라우트가 쓰는 처리기. 안전 추출(knowledge, 조각 29)과 등록 단계(조각 34)가 연결되기 전까지는
 * 준비 중(503)으로 답한다. 연결되면 세션 사용자·세션 db 로 makeUploadIntakeDeps 를 불러 handleUploadRequest 에 넘긴다.
 */
export function uploadHandler(req: Request): Promise<Response> {
  return handleUploadRequest(req, null);
}
