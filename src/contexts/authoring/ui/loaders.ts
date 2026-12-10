import "server-only";
import { hasOpenAI } from "@/shared/env";
import { UPLOAD_LIMITS, UPLOAD_REJECT_MESSAGE, extensionKind } from "@/contexts/knowledge";
import type { Result } from "@/shared/result";
import { getLimitSettings, type LimitSettings, type MonthUsage } from "../application/limit-settings";
import { sessionLimitDeps } from "./deps";
import type { UploadFormInfo } from "./upload-form-rules";

/** /admin/limits 페이지용. 관리자가 아니면 err (페이지가 requireAdmin 으로 먼저 막는다) */
export async function loadLimitSettings(): Promise<Result<{ settings: LimitSettings; usage: MonthUsage }>> {
  return getLimitSettings(await sessionLimitDeps());
}

const FORM_EXTENSIONS = ["pdf", "md", "markdown", "txt", "html", "htm"].filter((e) => extensionKind(e) !== null);

/** 업로드 생성 폼(W5)용 표시 정보. 키가 없으면 enabled=false 로 화면을 숨긴다. 한도·상한 판단은 서버 입구가 한다 */
export async function loadUploadFormInfo(): Promise<UploadFormInfo> {
  return {
    enabled: hasOpenAI(),
    maxBytes: UPLOAD_LIMITS.maxBytes,
    extensions: FORM_EXTENSIONS,
    messages: { empty: UPLOAD_REJECT_MESSAGE.empty, too_large: UPLOAD_REJECT_MESSAGE.too_large, unsupported: UPLOAD_REJECT_MESSAGE.unsupported },
    // 모델 단가 설정이 아직 없다(AuthoringDeps.prices 공급 조각 대기) — 생기면 estimateCost 결과로 채운다
    perQuestionUsd: null,
  };
}
