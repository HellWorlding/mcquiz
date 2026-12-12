import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { sessionDb } from "@/shared/db/server";
import type { TrackId } from "../domain/lesson";
import { listLessonMeta, listTracks } from "../application/lessons";
import { makeCurriculumDeps } from "../infrastructure/make-deps";

/** 세션 사용자 + RLS 클라이언트 */
async function sessionDeps() {
  const [db, user] = await Promise.all([sessionDb(), getCurrentUser()]);
  return makeCurriculumDeps(db, user);
}

/** 로드맵 지도용: 트랙과 레슨 메타(본문 없음)를 한 번에 */
export async function loadLessonMap(subjectId: string, trackId?: TrackId) {
  const deps = await sessionDeps();
  const [tracks, lessons] = await Promise.all([listTracks(deps, subjectId), listLessonMeta(deps, { subjectId, trackId })]);
  return { tracks, lessons };
}
