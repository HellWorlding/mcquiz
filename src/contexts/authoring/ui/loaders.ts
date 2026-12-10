import "server-only";
import type { Result } from "@/shared/result";
import { getLimitSettings, type LimitSettings, type MonthUsage } from "../application/limit-settings";
import { sessionLimitDeps } from "./deps";

/** /admin/limits 페이지용. 관리자가 아니면 err (페이지가 requireAdmin 으로 먼저 막는다) */
export async function loadLimitSettings(): Promise<Result<{ settings: LimitSettings; usage: MonthUsage }>> {
  return getLimitSettings(await sessionLimitDeps());
}
