import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { makeCatalogApi, personalCatalog } from "@/contexts/catalog/server";
import { sessionDb } from "@/shared/db/server";
import { hasOpenAI } from "@/shared/env";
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

/** 변형 만들기 전체 deps. 모델 단가를 모르는 등(price_unknown) 만들 수 없으면 null — 화면은 숨겨지고 액션은 unavailable */
export async function sessionVariantDeps(): Promise<AuthoringDeps | null> {
  // 화면 조건(isVariantEnabled)과 같게: OpenAI 키가 없으면 접수(admit)에 닿기 전에 막는다
  if (!hasOpenAI()) return null;
  // 생성·검증 어댑터와 모든 컨텍스트 조립은 버튼을 눌렀을 때만 불러온다(풀이·저장함 화면의 콜드 스타트 단축)
  const [db, user, { makeVariantDeps }] = await Promise.all([sessionDb(), getCurrentUser(), import("../infrastructure/make-deps")]);
  const r = await makeVariantDeps(db, user);
  return r.ok ? r.data : null;
}
