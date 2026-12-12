import { orderUnits, type SummaryUnitRef } from "./summary";
import { sortTracks, type LessonMeta, type Track, type TrackId } from "./lesson";

/** 지도에 놓이는 레슨 한 칸: 레슨 메타 + 그 단원 이름 + 새 단원의 첫 칸인지 */
export type RoadmapStop = { lesson: LessonMeta; unitTitle: string | null; firstOfUnit: boolean };

/** 트랙 고르기 칩 하나. trackId null = 기본 트랙(name null). 진행도는 게시된 레슨만 센다 */
export type RoadmapTrackOption = { trackId: TrackId; name: string | null; done: number; total: number };

/** 검색 인자 ?track= 에서 기본 트랙을 가리키는 값 */
export const DEFAULT_TRACK_PARAM = "default";
export const trackParam = (trackId: TrackId): string => trackId ?? DEFAULT_TRACK_PARAM;

/**
 * 고를 수 있는 트랙들(기본 트랙 먼저, 그다음 트랙 순서). 레슨이 하나라도 보이는 트랙만 넣고,
 * includeEmpty(편집자)면 빈 트랙도 넣는다. 진행도 done/total 은 게시된 레슨만 센다(초안은 분모에 안 들어간다).
 */
export function roadmapTrackOptions(lessons: LessonMeta[], tracks: Track[] = [], completed: ReadonlySet<string> = new Set(), includeEmpty = false): RoadmapTrackOption[] {
  const count = (trackId: TrackId) => {
    const mine = lessons.filter((l) => l.trackId === trackId);
    const pub = mine.filter((l) => l.status === "published");
    return { any: mine.length > 0, done: pub.filter((l) => completed.has(l.id)).length, total: pub.length };
  };
  const out: RoadmapTrackOption[] = [];
  const def = count(null);
  if (def.any || (tracks.length === 0 && includeEmpty)) out.push({ trackId: null, name: null, done: def.done, total: def.total });
  for (const t of sortTracks(tracks)) {
    const c = count(t.id);
    if (c.any || includeEmpty) out.push({ trackId: t.id, name: t.name, done: c.done, total: c.total });
  }
  return out;
}

/** ?track= 값으로 트랙을 고른다. 모르는 값·없는 값이면 첫 선택지(기본 트랙 우선), 선택지가 없으면 기본 트랙 */
export function pickRoadmapTrack(options: RoadmapTrackOption[], wanted?: string | null): TrackId {
  if (wanted) {
    const hit = options.find((o) => trackParam(o.trackId) === wanted);
    if (hit) return hit.trackId;
  }
  return options[0]?.trackId ?? null;
}

/**
 * 지도에 그릴 레슨을 고르고 순서를 정한다. 트랙은 wanted(?track=)가 있으면 그것, 아니면 기본 트랙 우선·없으면 순서상 첫 트랙.
 * 순서는 단원 트리 순서 → 같은 단원 안은 제목·id. 단원을 못 찾은 레슨은 뒤. 편집자(includeEmpty)에게는 초안 칸도 들어가지만
 * 진행도(options)는 게시된 레슨만 센다.
 */
export function buildRoadmap(
  lessons: LessonMeta[],
  units: SummaryUnitRef[],
  tracks: Track[] = [],
  opts: { wanted?: string | null; completed?: ReadonlySet<string>; includeEmpty?: boolean } = {},
): { trackId: TrackId; stops: RoadmapStop[]; options: RoadmapTrackOption[] } {
  const options = roadmapTrackOptions(lessons, tracks, opts.completed, opts.includeEmpty);
  const trackId = pickRoadmapTrack(options, opts.wanted);
  const ordered = orderUnits(units);
  const rank = new Map(ordered.map((u, i) => [u.id, i]));
  const title = new Map(units.map((u) => [u.id, u.title]));
  const mine = lessons
    .filter((l) => l.trackId === trackId)
    .sort((a, b) => (rank.get(a.unitId) ?? Infinity) - (rank.get(b.unitId) ?? Infinity) || a.title.localeCompare(b.title, "ko") || a.id.localeCompare(b.id));
  const stops = mine.map((lesson, i) => ({
    lesson,
    unitTitle: title.get(lesson.unitId) ?? null,
    firstOfUnit: i === 0 || mine[i - 1].unitId !== lesson.unitId,
  }));
  return { trackId, stops, options };
}

export type RoadmapNode = { index: number; x: number; y: number; /** 이름표가 놓이는 쪽 */ side: "left" | "right" };
export type RoadmapLayout = { width: number; height: number; nodes: RoadmapNode[]; /** SVG path 의 d */ pathD: string };

export const ROADMAP_WIDTH = 360;
export const ROADMAP_STEP = 120;
const TOP = 48;
const BOTTOM = 80;
/** 지그재그 x 자리: 왼쪽·오른쪽을 번갈아 */
const XS = [96, 264] as const;

/**
 * 지그재그 좌표. 레슨 i 는 왼쪽·오른쪽을 번갈아 놓이고 세로 간격은 일정하다.
 * 길은 이어진 점 사이를 S 자 곡선(세로 접선)으로 잇는다. 레슨이 0 이면 빈 길.
 */
export function roadmapLayout(count: number): RoadmapLayout {
  const n = Math.max(0, Math.floor(count));
  const nodes: RoadmapNode[] = Array.from({ length: n }, (_, i) => {
    const left = i % 2 === 0;
    return { index: i, x: left ? XS[0] : XS[1], y: TOP + i * ROADMAP_STEP, side: left ? "left" : "right" };
  });
  const height = n === 0 ? 0 : TOP + (n - 1) * ROADMAP_STEP + BOTTOM;
  let pathD = "";
  nodes.forEach((p, i) => {
    if (i === 0) {
      pathD = `M ${p.x} ${p.y}`;
      return;
    }
    const q = nodes[i - 1];
    const mid = (q.y + p.y) / 2;
    pathD += ` C ${q.x} ${mid} ${p.x} ${mid} ${p.x} ${p.y}`;
  });
  return { width: ROADMAP_WIDTH, height, nodes, pathD };
}
