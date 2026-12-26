import "server-only";
import { cache } from "react";
import { getAuthUser, sessionIsAdmin, startProfile } from "@/contexts/access/server";
import { makeCatalogApi } from "@/contexts/catalog/server";
import { sessionDb } from "@/shared/db/server";
import { requestLimiter } from "@/shared/request-limit";
import type { LearningDeps } from "../application/ports";
import { learningApiFrom, type LearningApi } from "../application/api";
import { makeLearningDeps } from "./make-deps";
import { withReadMemo } from "./request-memo";
import { practiceOverviewReadModel } from "./supabase/stats.repo";

/** 토큰 사용자 + 세션 클라이언트. 프로필(관리자 여부)은 기다리지 않고 시작만 해 두고, deps 의 isAdmin 이 필요할 때 기다린다 */
const sessionParts = cache(async () => {
  const [db, user] = await Promise.all([sessionDb(), getAuthUser()]);
  if (user) startProfile();
  return { db, user };
});

/** 요청의 쿠키 세션으로 만든 Learning deps (서버 액션·페이지 로더용). 요청당 한 번 */
export const sessionLearningDeps = cache(async (): Promise<LearningDeps> => {
  const { db, user } = await sessionParts();
  return makeLearningDeps(db, user, { catalog: makeCatalogApi(db, user, { isAdmin: sessionIsAdmin }), isAdmin: sessionIsAdmin });
});

/**
 * 페이지 로더 전용 deps: 같은 요청 안에서 과목·단원·세트·통계·숨김·문항 본문 읽기를 한 번만 보내고(withReadMemo),
 * 읽기는 요청 하나가 나눠 쓰는 실행기(requestLimiter)를 지나 동시 상한을 지킨다.
 * 서버 액션은 쓰고 다시 읽을 수 있으므로 sessionLearningDeps 를 쓴다
 */
export const pageLearningDeps = cache(async (): Promise<LearningDeps> => withReadMemo(await sessionLearningDeps(), requestLimiter()));

/**
 * 문제 풀기 과목 화면의 숫자 읽기 모델. 사용자 조회(auth.getUser + 프로필)를 기다리지 않는다:
 * 세션 클라이언트의 토큰으로 DB 가 사용자를 정하고(auth.uid) RLS 가 범위를 정한다. 요청당 한 번
 */
export const sessionPracticeOverview = cache(async () => ({ overview: practiceOverviewReadModel(await sessionDb()) }));

export async function sessionLearningApi(): Promise<LearningApi> {
  return learningApiFrom(await sessionLearningDeps());
}

/** 같은 요청의 Catalog 공개 API (묶음 추가 등 풀이 화면이 부르는 Catalog 액션용) */
export const sessionCatalogApi = cache(async () => {
  const { db, user } = await sessionParts();
  return makeCatalogApi(db, user, { isAdmin: sessionIsAdmin });
});
