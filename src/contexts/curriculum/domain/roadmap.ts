import { orderUnits, type SummaryUnitRef } from "./summary";
import { sortTracks, type LessonMeta, type Track, type TrackId } from "./lesson";

/**
 * 지도에 놓이는 레슨 한 칸: 레슨 메타 + 칸 위에 띄울 단원 이름 + 새 단원의 첫 칸인지.
 * 소단원 레슨은 상위 단원으로 묶는다(단원 > 개념 5개면 이름은 첫 개념 위에 한 번). 이름이 레슨 제목과 같으면 null(두 번 쓰지 않는다)
 */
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

/** 번호 머리("3강 - ", "04 ", "1.2 ")와 공백을 뺀 이름. 단원 이름과 레슨 제목이 사실상 같은지 볼 때만 쓴다 */
const bareName = (s: string): string => s.replace(/^\s*\d+(?:\.\d+)*\s*(?:강|장|절|과|단원)?\s*[-–—.):]?\s*/, "").replace(/\s+/g, "");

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
  const byId = new Map(units.map((u) => [u.id, u]));
  // 소단원이면 상위 단원이 묶음, 최상위 단원이면 자기 자신이 묶음
  const groupOf = (unitId: string) => {
    const u = byId.get(unitId);
    return (u?.parentId ? byId.get(u.parentId) : undefined) ?? u ?? null;
  };
  const mine = lessons
    .filter((l) => l.trackId === trackId)
    .sort((a, b) => (rank.get(a.unitId) ?? Infinity) - (rank.get(b.unitId) ?? Infinity) || a.title.localeCompare(b.title, "ko") || a.id.localeCompare(b.id));
  const stops = mine.map((lesson, i) => {
    const group = groupOf(lesson.unitId);
    const prev = i === 0 ? null : mine[i - 1].unitId;
    return {
      lesson,
      unitTitle: group && bareName(group.title) !== bareName(lesson.title) ? group.title : null,
      firstOfUnit: prev === null || (groupOf(prev)?.id ?? prev) !== (group?.id ?? lesson.unitId),
    };
  });
  return { trackId, stops, options };
}

export type RoadmapNode = { index: number; x: number; y: number; row: number; col: number };
export type RoadmapLayout = { width: number; height: number; rows: number; nodes: RoadmapNode[]; /** SVG path 의 d */ pathD: string };

/** 한 줄에 놓이는 칸 수 */
export const ROADMAP_COLS = 3;
export const ROADMAP_WIDTH = 412;
/** 줄 간격: 칸(56) + 아래 레슨 제목 3줄 + 되돌아가는 길 + 다음 줄 위 단원 이름 2줄이 겹치지 않는 높이 */
export const ROADMAP_ROW = 180;
/** 칸에서 되돌아가는 길까지의 세로 거리 (제목 3줄 아래) */
export const ROADMAP_LANE = 100;
/** 꺾임(반타원)의 가로 반지름. 양 끝 칸 x 에서 이만큼 나가도 폭 안이다 */
export const ROADMAP_TURN = 62;
const TOP = 72;
const BOTTOM = 96;
/** 한 줄의 칸 x 자리(왼쪽 → 오른쪽). 양 끝은 꺾임이 폭 안에 들도록 안쪽으로 */
const XS = [76, 206, 336] as const;

/**
 * 지그재그 좌표. 모든 줄이 왼쪽 → 오른쪽(1 2 3 / 4 5 6)이고, 길은 줄 끝에서 오른쪽으로 꺾여
 * 두 줄 사이를 왼쪽으로 되돌아간 뒤 다시 꺾여 다음 줄 첫 칸으로 들어간다. 길은 굵은 띠 하나. 레슨이 0 이면 빈 길.
 */
export function roadmapLayout(count: number): RoadmapLayout {
  const n = Math.max(0, Math.floor(count));
  const rows = Math.ceil(n / ROADMAP_COLS);
  const nodes: RoadmapNode[] = Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / ROADMAP_COLS);
    const col = i % ROADMAP_COLS;
    return { index: i, row, col, x: XS[col], y: TOP + row * ROADMAP_ROW };
  });
  const height = n === 0 ? 0 : TOP + (rows - 1) * ROADMAP_ROW + BOTTOM;
  let pathD = "";
  nodes.forEach((p, i) => {
    const prev = nodes[i - 1];
    if (!prev) pathD = `M ${p.x} ${p.y}`;
    else if (p.row === prev.row) pathD += ` L ${p.x} ${p.y}`;
    else {
      const lane = prev.y + ROADMAP_LANE;
      pathD += ` A ${ROADMAP_TURN} ${ROADMAP_LANE / 2} 0 0 1 ${prev.x} ${lane} L ${p.x} ${lane} A ${ROADMAP_TURN} ${(p.y - lane) / 2} 0 0 0 ${p.x} ${p.y}`;
    }
  });
  return { width: ROADMAP_WIDTH, height, rows, nodes, pathD };
}
