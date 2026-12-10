import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { sessionDb } from "@/shared/db/server";
import type { LimitSettingsDeps } from "../application/limit-settings";
import type { AuthoringDeps } from "../application/ports";
import { settingsRepo } from "../infrastructure/supabase/settings.repo";

/** 세션 사용자 + RLS 클라이언트 (한도 설정 화면 로더·액션 공용) */
export async function sessionLimitDeps(): Promise<LimitSettingsDeps> {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  return { user, settings: settingsRepo(db), now: () => new Date() };
}

/**
 * 변형 만들기 전체 deps. 원 문항 읽기(questions)·근거(evidence)·풀이 기록(records)·모델 단가(prices)·한도(limits) 어댑터가
 * 아직 없어(후속 조각) 준비되기 전에는 null 이고, 화면은 숨겨진다. 준비되면 이 함수와 VARIANT_ADAPTERS_READY 만 바꾼다.
 */
export const VARIANT_ADAPTERS_READY = false;
export async function sessionVariantDeps(): Promise<AuthoringDeps | null> {
  return null;
}
