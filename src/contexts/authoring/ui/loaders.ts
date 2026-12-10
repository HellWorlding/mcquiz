import "server-only";
import type { Result } from "@/shared/result";
import { getLimitSettings, type LimitSettings, type MonthUsage } from "../application/limit-settings";
import { listMySets, type MySubject } from "../application/my-sets";
import { sessionLimitDeps, sessionMySetsDeps, VARIANT_ADAPTERS_READY } from "./deps";
import { getCurrentUser } from "@/contexts/access/server";
import { hasOpenAI } from "@/shared/env";

/** /admin/limits 페이지용. 관리자가 아니면 err (페이지가 requireAdmin 으로 먼저 막는다) */
export async function loadLimitSettings(): Promise<Result<{ settings: LimitSettings; usage: MonthUsage }>> {
  return getLimitSettings(await sessionLimitDeps());
}

/** /account/sets 페이지용. 내 개인 과목과 세트 */
export async function loadMySets(): Promise<Result<MySubject[]>> {
  return listMySets(await sessionMySetsDeps());
}

/** 변형 만들기 버튼을 보일지: 키 있음(UG24) + 로그인 + 어댑터 준비. 아니면 버튼을 숨긴다 */
export async function isVariantEnabled(): Promise<boolean> {
  if (!VARIANT_ADAPTERS_READY || !hasOpenAI()) return false;
  return (await getCurrentUser()) !== null;
}
