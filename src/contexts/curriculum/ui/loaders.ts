import "server-only";
import { getCurrentUser } from "@/contexts/access/server";
import { sessionDb } from "@/shared/db/server";
import type { TrackId } from "../domain/lesson";
import type { SummaryUnitRef } from "../domain/summary";
import { listLessonMeta, listTracks } from "../application/lessons";
import { getGuestSummaryView, getSummaryView } from "../application/summaries";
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

/**
 * 키워드 요약 화면: 단원 목록(다른 컨텍스트 로더가 준 것)을 기다리는 동안 요약 행을 함께 읽는다.
 * 비로그인(게스트)은 공개 과목의 게시 요약만 주는 DB 함수(guest_summaries)로 읽는다 — 서비스 키·코드 거름 없음
 */
export async function loadSummaryView(subjectId: string, units: Promise<SummaryUnitRef[]>) {
  const [deps, unitList] = await Promise.all([sessionDeps(), units]);
  if (!deps.user) return getGuestSummaryView(deps, { subjectId, units: unitList });
  return getSummaryView(deps, { subjectId, units: unitList });
}
