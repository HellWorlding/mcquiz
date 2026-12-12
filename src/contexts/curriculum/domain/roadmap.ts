import { pickSummaryTrack, orderUnits, type SummaryUnitRef } from "./summary";
import type { LessonMeta, Track, TrackId } from "./lesson";

/** 지도에 놓이는 레슨 한 칸: 레슨 메타 + 그 단원 이름 + 새 단원의 첫 칸인지 */
export type RoadmapStop = { lesson: LessonMeta; unitTitle: string | null; firstOfUnit: boolean };

/**
 * 지도에 그릴 레슨을 고르고 순서를 정한다. 트랙은 기본 트랙(null) 우선, 없으면 순서상 첫 트랙만(조각 19 전까지).
 * 순서는 단원 트리 순서 → 같은 단원 안은 제목·id. 단원을 못 찾은 레슨은 뒤.
 */
export function buildRoadmap(lessons: LessonMeta[], units: SummaryUnitRef[], tracks: Track[] = []): { trackId: TrackId; stops: RoadmapStop[] } {
  const trackId = pickSummaryTrack(lessons, tracks);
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
  return { trackId, stops };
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
