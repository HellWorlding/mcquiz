import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { makeCatalogApi, personalCatalog } from "@/contexts/catalog/server";
import { sessionDb } from "@/shared/db/server";
import { err } from "@/shared/result";
import type { LimitSettingsDeps } from "../application/limit-settings";
import type { MySetsDeps } from "../application/my-sets";
import { jobRepo } from "../infrastructure/supabase/job.repo";
import type { AuthoringDeps } from "../application/ports";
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
  // 읽기만 쓴다: 쓰기용 service_role 은 만들지 않는다(불리면 실패)
  const jobs = jobRepo(db, () => { throw new Error("no admin in my-sets"); }, user?.id ?? null);
  return {
    user,
    jobs: { listMine: async (limit) => (user ? jobs.listMine(user.id, limit) : err("로그인이 필요합니다")) },
    catalog: { listSubjects: () => api.listSubjects(), listSets: (id) => api.listSets(id), setQuestionIds: (setId) => api.questionIds({ kind: "set", setId }) },
    personal: { deleteUnrecorded: (ids) => personal.deleteUnrecorded(ids) },
  };
}

/**
 * 변형 만들기 전체 deps. 원 문항 읽기(questions)·근거(evidence)·풀이 기록(records)·모델 단가(prices)·한도(limits) 어댑터가
 * 아직 없어(후속 조각) 준비되기 전에는 null 이고, 화면은 숨겨진다. 준비되면 이 함수와 VARIANT_ADAPTERS_READY 만 바꾼다.
 */
export const VARIANT_ADAPTERS_READY = false;
export async function sessionVariantDeps(): Promise<AuthoringDeps | null> {
  return null;
}
