import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { sessionDb } from "@/shared/db/server";
import type { LimitSettingsDeps } from "../application/limit-settings";
import { settingsRepo } from "../infrastructure/supabase/settings.repo";

/** 세션 사용자 + RLS 클라이언트 (한도 설정 화면 로더·액션 공용) */
export async function sessionLimitDeps(): Promise<LimitSettingsDeps> {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  return { user, settings: settingsRepo(db), now: () => new Date() };
}
