import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { makeCatalogApi, personalCatalog } from "@/contexts/catalog/server";
import { sessionDb } from "@/shared/db/server";
import type { LimitSettingsDeps } from "../application/limit-settings";
import type { MySetsDeps } from "../application/my-sets";
import { settingsRepo } from "../infrastructure/supabase/settings.repo";

/** 세션 사용자 + RLS 클라이언트 (한도 설정 화면 로더·액션 공용) */
export async function sessionLimitDeps(): Promise<LimitSettingsDeps> {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  return { user, settings: settingsRepo(db), now: () => new Date() };
}

/** 내 세트 목록(W3): 세션 사용자 + RLS 클라이언트. 개인 과목 읽기·삭제는 catalog 공개 API·함수로만 */
export async function sessionMySetsDeps(): Promise<MySetsDeps> {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  const api = makeCatalogApi(db, user, { ai: null });
  const personal = personalCatalog(db);
  return {
    user,
    catalog: { listSubjects: () => api.listSubjects(), listSets: (id) => api.listSets(id), setQuestionIds: (setId) => api.questionIds({ kind: "set", setId }) },
    personal: { deleteUnrecorded: (ids) => personal.deleteUnrecorded(ids) },
  };
}
