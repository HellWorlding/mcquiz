import type { CurrentUser } from "@/contexts/access";
import type { Db } from "@/shared/db/types";
import { curriculumApi, type CurriculumApi } from "../application/api";
import type { CurriculumDeps } from "../application/ports";
import { lessonRepo, summaryRepo, trackRepo } from "./supabase/curriculum.repo";

/** 세션(RLS) 클라이언트로 만든다. 게시 거름·과목 권한은 RLS 가 한다 */
export function makeCurriculumDeps(db: Db, user: CurrentUser | null): CurriculumDeps {
  return { user, tracks: trackRepo(db), lessons: lessonRepo(db), summaries: summaryRepo(db) };
}

/** 다른 컨텍스트에 주입하는 공개 API. db 는 세션 클라이언트(RLS) — 읽기 권한·게시 거름을 DB 가 한다 */
export function makeCurriculumApi(db: Db, user: CurrentUser | null): CurriculumApi {
  return curriculumApi(makeCurriculumDeps(db, user));
}
