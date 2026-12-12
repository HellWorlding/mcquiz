import type { CurrentUser } from "@/contexts/access";
import type { Db } from "@/shared/db/types";
import { curriculumApi, type CurriculumApi } from "../application/api";
import type { ContentDeps, CurriculumDeps } from "../application/ports";
import type { SummaryUnitRef } from "../domain/summary";
import { contentRepo, lessonRepo, summaryRepo, trackRepo } from "./supabase/curriculum.repo";

/** 세션(RLS) 클라이언트로 만든다. 게시 거름·과목 권한은 RLS 가 한다 */
export function makeCurriculumDeps(db: Db, user: CurrentUser | null): CurriculumDeps {
  return { user, tracks: trackRepo(db), lessons: lessonRepo(db), summaries: summaryRepo(db) };
}

/** 다른 컨텍스트에 주입하는 공개 API. db 는 세션 클라이언트(RLS) — 읽기 권한·게시 거름을 DB 가 한다 */
export function makeCurriculumApi(db: Db, user: CurrentUser | null): CurriculumApi {
  return curriculumApi(makeCurriculumDeps(db, user));
}

/** 반입·내보내기 deps. 단원 목록은 catalog 공개 API 가 주고(다른 컨텍스트 표를 직접 읽지 않는다), 쓰기는 세션 클라이언트(RLS·반입 함수) */
export function makeContentDeps(db: Db, user: CurrentUser | null, parts: { listUnits(subjectId: string): Promise<SummaryUnitRef[]> }): ContentDeps {
  return { ...makeCurriculumDeps(db, user), units: { list: parts.listUnits }, content: contentRepo(db) };
}
