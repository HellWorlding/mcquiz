import type { CurrentUser } from "@/contexts/access";
import type { Db } from "@/shared/db/types";
import type { CurriculumDeps } from "../application/ports";
import { lessonRepo, summaryRepo, trackRepo } from "./supabase/curriculum.repo";

/** 세션(RLS) 클라이언트로 만든다. 게시 거름·과목 권한은 RLS 가 한다 */
export function makeCurriculumDeps(db: Db, user: CurrentUser | null): CurriculumDeps {
  return { user, tracks: trackRepo(db), lessons: lessonRepo(db), summaries: summaryRepo(db) };
}
