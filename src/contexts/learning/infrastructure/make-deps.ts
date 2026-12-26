import { adminFlag, type AuthUser, type CurrentUser } from "@/contexts/access";
import type { Db } from "@/shared/db/types";
import type { LearningDeps } from "../application/ports";
import { learningApiFrom, type LearningApi } from "../application/api";
import { catalogQuestions, type CatalogApiSubset } from "./catalog.adapter";
import { attemptRepo } from "./supabase/attempt.repo";
import { examRepo } from "./supabase/exam.repo";
import { lessonProgressRepo } from "./supabase/lesson-progress.repo";
import { hiddenRepo } from "./supabase/hidden.repo";
import { markRepo } from "./supabase/mark.repo";
import { noteRepo } from "./supabase/note.repo";
import { sessionRepo } from "./supabase/session.repo";
import { statsReadModel } from "./supabase/stats.repo";

export type LearningExtra = {
  catalog: CatalogApiSubset;
  /** 관리자 여부(DB 프로필)를 늦게 읽는 함수. 없으면 user 에 실린 isAdmin(CurrentUser) — 토큰 사용자만 넘기면 관리자가 아닌 것으로 본다 */
  isAdmin?: () => Promise<boolean>;
};

/** 세션 클라이언트(RLS) + Catalog 공개 API 로 포트를 채운다 */
export function makeLearningDeps(db: Db, user: AuthUser | CurrentUser | null, extra: LearningExtra): LearningDeps {
  return {
    user,
    isAdmin: extra.isAdmin ?? (async () => adminFlag(user)),
    attempts: attemptRepo(db),
    sessions: sessionRepo(db),
    marks: markRepo(db),
    notes: noteRepo(db),
    hidden: hiddenRepo(db),
    exams: examRepo(db),
    lessonProgress: lessonProgressRepo(db),
    stats: statsReadModel(db, user?.id ?? null),
    catalog: catalogQuestions(extra.catalog),
    clock: { now: () => new Date().toISOString() },
    rng: { seed: () => Date.now() & 0xffff },
  };
}

export function makeLearningApi(db: Db, user: AuthUser | CurrentUser | null, extra: LearningExtra): LearningApi {
  return learningApiFrom(makeLearningDeps(db, user, extra));
}
