import "server-only";
import { ok } from "@/shared/result";
import type { Lesson, TrackId } from "../domain/lesson";
import type { SummaryUnitRef } from "../domain/summary";
import { buildRoadmap, nextLessonOf, trackParam, DEFAULT_TRACK_PARAM, type NextLesson } from "../domain/roadmap";
import { getLesson, listLessonMeta, listTracks } from "../application/lessons";
import { getGuestSummaryMap, getGuestSummaryUnit, getGuestSummaryView, getSummaryMap, getSummaryUnit, getSummaryView } from "../application/summaries";
import { lessonPageImages } from "../application/images";
import { getLessonPrintView } from "../application/print";
import { sessionDeps, sessionImageDeps } from "../infrastructure/session-deps";
import { makeLessonAddressDeps } from "../infrastructure/make-deps";
import { resolveLessonSegment } from "../application/address";
import { sessionDb } from "@/shared/db/server";
import { withoutHiddenLessons } from "./print-hidden";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 로드맵 지도용: 트랙과 레슨 메타(본문 없음)와 편집 권한을 한 번에 */
export async function loadLessonMap(subjectId: string, trackId?: TrackId) {
  const deps = await sessionDeps();
  const [tracks, lessons, canEdit] = await Promise.all([listTracks(deps, subjectId), listLessonMeta(deps, { subjectId, trackId }), deps.tracks.canEdit(subjectId)]);
  return { tracks, lessons, canEdit };
}

/** 트랙과 레슨 메타만 (편집 권한을 쓰지 않는 다음 레슨 계산용) */
async function loadLessonMeta(subjectId: string) {
  const deps = await sessionDeps();
  const [tracks, lessons] = await Promise.all([listTracks(deps, subjectId), listLessonMeta(deps, { subjectId })]);
  return { tracks, lessons };
}

/**
 * 키워드 요약 전체(인쇄 화면): 단원 목록(다른 컨텍스트 로더가 준 것)을 기다리는 동안 요약 행을 함께 읽는다.
 * 비로그인(게스트)은 공개 과목의 게시 요약만 주는 DB 함수(guest_summaries)로 읽는다 — 서비스 키·코드 거름 없음
 */
export async function loadSummaryView(subjectId: string, units: Promise<SummaryUnitRef[]>) {
  const [deps, unitList] = await Promise.all([sessionDeps(), units]);
  if (!deps.user) return getGuestSummaryView(deps, { subjectId, units: unitList });
  return getSummaryView(deps, { subjectId, units: unitList });
}

/**
 * 키워드 요약 목차(지도, 2026-12-26 결정 "로드맵처럼"): 본문 없는 행 목록과 과목 단위 행만 읽는다(단원 행 본문은 읽지 않는다).
 * 단원 목록·숨긴 단원(다른 컨텍스트 로더가 준 promise)과 함께 기다린다. 게스트는 공개 과목의 게시 요약만 주는 DB 함수(guest_summaries)로 읽는다
 */
export async function loadSummaryMap(subjectId: string, units: Promise<SummaryUnitRef[]>, hidden: Promise<ReadonlySet<string>>) {
  // sessionDeps 가 던지면 use case 가 두 promise 를 기다리지 않는다 → 거부가 "처리 안 됨" 으로 남지 않게 표시만 해 둔다
  // (use case 는 그대로 기다리므로 실패는 Result 로 바뀐다)
  units.catch(() => {});
  hidden.catch(() => {});
  const deps = await sessionDeps();
  const input = { subjectId, units, hidden };
  return deps.user ? getSummaryMap(deps, input) : getGuestSummaryMap(deps, input);
}

/**
 * 키워드 요약 강 화면: 그 단원의 행과 과목 단위 행만 본문을 읽는다. data 가 null 이면 볼 수 없는 단원(화면은 404).
 * 주소 값 검사·소문자 맞춤은 use case 가 한다. 게스트는 guest_summaries 를 서버에서 한 단원으로 거른다
 */
export async function loadSummaryUnit(subjectId: string, unitId: string, units: Promise<SummaryUnitRef[]>, hidden: Promise<ReadonlySet<string>>) {
  units.catch(() => {});
  hidden.catch(() => {});
  const deps = await sessionDeps();
  const input = { subjectId, unitId, units, hidden };
  return deps.user ? getSummaryUnit(deps, input) : getGuestSummaryUnit(deps, input);
}

/**
 * 레슨 책 보기용: 본문 포함 한 편. 읽을 수 없는 레슨·초안(학습자)은 lesson 이 null.
 * (편집 권한은 화면이 쓰지 않아 읽지 않는다. 편집자가 초안을 보는 것은 RLS 가 정한다)
 * lessonId 가 uuid 모양이 아니면 DB 를 부르지 않고 null (DB 오류 문구 대신 404)
 */
export async function loadLesson(lessonId: string) {
  const deps = await sessionDeps();
  if (!UUID.test(lessonId)) return { lesson: ok<Lesson | null>(null) };
  return { lesson: await getLesson(deps, lessonId) };
}

/** 레슨 한 쪽의 그림 서명 주소(10분)와 막은 주소. 쪽 본문 렌더(조각 15)가 urls 로 mcq-image: 를 바꿔 그린다 */
export async function loadLessonPageImages(lessonId: string, page: number) {
  return lessonPageImages(await sessionImageDeps(), { lessonId, page });
}

/**
 * 레슨 인쇄 화면: 과목의 레슨 본문과 그림 서명 주소를 한 번에. 단원 목록(다른 컨텍스트 로더가 준 것)을 기다리는 동안 함께 읽는다.
 * hiddenUnitIds = 내가 숨긴 단원(하위 포함, learning 로더가 준 것). 그 단원의 레슨은 인쇄하지 않는다 (로드맵 지도와 같게, D-053)
 */
export async function loadLessonPrint(subjectId: string, units: Promise<SummaryUnitRef[]>, hiddenUnitIds?: Promise<ReadonlySet<string>>) {
  const [deps, unitList, gone] = await Promise.all([sessionImageDeps(), units, hiddenUnitIds ?? new Set<string>()]);
  return getLessonPrintView(withoutHiddenLessons(deps, gone), { subjectId, units: unitList });
}

/**
 * 지금 레슨의 다음 레슨(로드맵과 같은 순서·같은 트랙, 게시된 것만). 레슨 메타와 단원만 읽는다(본문 없음).
 * 읽기에 실패하면 null — 다음 버튼이 없을 뿐 레슨 화면은 그대로 열린다
 */
/**
 * 다음 레슨. 트랙은 주소의 ?track= 이 아니라 지금 레슨이 속한 트랙으로 정한다(이어서 하기 링크처럼 ?track= 없이 들어와도 맞게).
 * query 는 다음 레슨 링크에 붙일 "?track=…"(기본 트랙이면 빈 문자열)
 */
export async function loadNextLesson(subjectId: string, lessonId: string, units: Promise<SummaryUnitRef[]>): Promise<(NextLesson & { query: string }) | null> {
  const [map, unitList] = await Promise.all([loadLessonMeta(subjectId), units.catch(() => null)]);
  if (!map.lessons.ok || !map.tracks.ok || !unitList) return null;
  const me = map.lessons.data.find((l) => l.id === lessonId);
  if (!me) return null;
  const wanted = trackParam(me.trackId);
  const { stops } = buildRoadmap(map.lessons.data, unitList, map.tracks.data, { wanted });
  const next = nextLessonOf(stops, lessonId);
  return next ? { ...next, query: wanted === DEFAULT_TRACK_PARAM ? "" : `?track=${encodeURIComponent(wanted)}` } : null;
}

/** 레슨 칸 → 레슨 (주소 2/4, 세션 클라이언트 + RLS). unitId null 은 id 칸만(옛 주소) */
export async function resolveLesson(unitId: string | null, segment: string) {
  return resolveLessonSegment(makeLessonAddressDeps(await sessionDb()), unitId, segment);
}
