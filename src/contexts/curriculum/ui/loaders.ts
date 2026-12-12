import "server-only";
import type { TrackId } from "../domain/lesson";
import type { SummaryUnitRef } from "../domain/summary";
import { listLessonMeta, listTracks } from "../application/lessons";
import { getGuestSummaryView, getSummaryView } from "../application/summaries";
import { lessonPageImages } from "../application/images";
import { sessionDeps, sessionImageDeps } from "../infrastructure/session-deps";

/** 로드맵 지도용: 트랙과 레슨 메타(본문 없음)와 편집 권한을 한 번에 */
export async function loadLessonMap(subjectId: string, trackId?: TrackId) {
  const deps = await sessionDeps();
  const [tracks, lessons, canEdit] = await Promise.all([listTracks(deps, subjectId), listLessonMeta(deps, { subjectId, trackId }), deps.tracks.canEdit(subjectId)]);
  return { tracks, lessons, canEdit };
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

/** 레슨 한 쪽의 그림 서명 주소(10분)와 막은 주소. 쪽 본문 렌더(조각 15)가 urls 로 mcq-image: 를 바꿔 그린다 */
export async function loadLessonPageImages(lessonId: string, page: number) {
  return lessonPageImages(await sessionImageDeps(), { lessonId, page });
}
