import "server-only";
import type { TrackId } from "../domain/lesson";
import type { SummaryUnitRef } from "../domain/summary";
import { listLessonMeta, listTracks } from "../application/lessons";
import { getSummaryView } from "../application/summaries";
import { sessionDeps } from "../infrastructure/session-deps";

/** 로드맵 지도용: 트랙과 레슨 메타(본문 없음)와 편집 권한을 한 번에 */
export async function loadLessonMap(subjectId: string, trackId?: TrackId) {
  const deps = await sessionDeps();
  const [tracks, lessons, canEdit] = await Promise.all([listTracks(deps, subjectId), listLessonMeta(deps, { subjectId, trackId }), deps.tracks.canEdit(subjectId)]);
  return { tracks, lessons, canEdit };
}

/** 키워드 요약 화면: 단원 목록(다른 컨텍스트 로더가 준 것)을 기다리는 동안 요약 행을 함께 읽는다 */
export async function loadSummaryView(subjectId: string, units: Promise<SummaryUnitRef[]>) {
  const [deps, unitList] = await Promise.all([sessionDeps(), units]);
  return getSummaryView(deps, { subjectId, units: unitList });
}
