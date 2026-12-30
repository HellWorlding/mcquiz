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

/** 번호 머리("3강 - ", "04 ", "1.2 ")와 나머지 이름. 숫자가 이름에 붙어 있으면("2진수", "3D") 번호로 보지 않는다 */
function splitNumber(s: string): { no: string | null; name: string } {
  const m = /^\s*(\d+(?:\.\d+)*)(?:\s*(?:강|장|절|과|단원)(?=[\s\-–—.):]|$)\s*[-–—.):]?|\s*[-–—.):]|(?=\s))\s*/.exec(s);
  return { no: m ? m[1].replace(/^0+(?=\d)/, "") : null, name: s.slice(m ? m[0].length : 0).replace(/\s+/g, "") };
}
/** 단원 이름과 레슨 제목이 사실상 같은가. 둘 다 번호가 있으면 번호도 같아야 한다 */
function sameName(a: string, b: string): boolean {
  const x = splitNumber(a);
  const y = splitNumber(b);
  return x.name === y.name && (x.no === null || y.no === null || x.no === y.no);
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
      unitTitle: group && !sameName(group.title, lesson.title) ? group.title : null,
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
/** 레슨 제목 한 줄 높이(text-sm leading-tight)와 최대 줄 수 */
export const ROADMAP_TITLE_LINE = 18;
export const ROADMAP_TITLE_MAX_LINES = 3;
/** 되돌아가는 길에서 다음 줄 칸까지: 단원 이름이 있는 줄 / 없는 줄 */
export const ROADMAP_DROP = { label: 70, plain: 50 } as const;
/** 꺾임(반타원)의 가로 반지름. 양 끝 칸 x 에서 이만큼 나가도 폭 안이다 */
export const ROADMAP_TURN = 62;
const TOP = 72;
const BOTTOM = 96;
/** 칸 중심에서 제목 시작까지, 제목 끝에서 길 중심까지 */
const TITLE_TOP = 32;
const TITLE_GAP = 12;
/** 제목 한 줄에 들어가는 폭: 글자 자리 118px ÷ 14px (한글 한 글자 = 1) */
const TITLE_EM = 8.4;
/** 한 줄의 칸 x 자리(왼쪽 → 오른쪽). 양 끝은 꺾임이 폭 안에 들도록 안쪽으로 */
const XS = [76, 206, 336] as const;

/**
 * 지도 칸 하나에 놓일 글자. label = 칸 위에 띄울 단원 이름(없으면 null), draft 면 제목 앞에 "초안" 표시가 붙는다.
 * meta = 제목 아래 작은 한 줄이 더 있다(키워드 요약 목차의 "키워드 12 · ★ 3"). 로드맵 지도는 쓰지 않는다
 */
export type RoadmapCell = { title: string; label: string | null; draft?: boolean; meta?: boolean };

const emOf = (s: string): number => [...s].reduce((n, c) => n + (/[\u1100-\uffdc]/.test(c) ? 1 : 0.6), 0);

/** 제목이 차지할 줄 수 어림(1~3). 낱말 단위로 줄을 바꾸고, 한 줄보다 긴 낱말은 쪼갠다 */
export function titleLines(title: string, draft = false): number {
  let lines = 1;
  let used = draft ? 3.6 : 0;
  for (const word of title.trim().split(/\s+/)) {
    const w = emOf(word);
    const gap = used > 0 ? 0.3 : 0;
    if (used + gap + w <= TITLE_EM) used += gap + w;
    else {
      if (used > 0) lines += 1;
      lines += Math.ceil(w / TITLE_EM) - 1;
      used = w % TITLE_EM || TITLE_EM;
    }
  }
  return Math.min(lines, ROADMAP_TITLE_MAX_LINES);
}

/**
 * 지그재그 좌표. 모든 줄이 왼쪽 → 오른쪽(1 2 3 / 4 5 6)이고, 길은 줄 끝에서 오른쪽으로 꺾여
 * 두 줄 사이를 왼쪽으로 되돌아간 뒤 다시 꺾여 다음 줄 첫 칸으로 들어간다. 길은 굵은 띠 하나. 레슨이 0 이면 빈 길.
 * 줄 간격은 줄마다 다르다: 윗줄 제목이 3줄이거나 아랫줄에 단원 이름이 있을 때만 넓힌다.
 */
export function roadmapLayout(cells: RoadmapCell[]): RoadmapLayout {
  const rows = Math.ceil(cells.length / ROADMAP_COLS);
  const rowCells = (row: number) => cells.slice(row * ROADMAP_COLS, (row + 1) * ROADMAP_COLS);
  const ys: number[] = [];
  const lanes: number[] = []; // lanes[r] = r 번째 줄 아래 되돌아가는 길의 y
  for (let r = 0; r < rows; r++) {
    ys.push(r === 0 ? TOP : lanes[r - 1] + (rowCells(r).some((c) => c.label) ? ROADMAP_DROP.label : ROADMAP_DROP.plain));
    // 한 줄 제목만 있어도 두 줄 자리를 둬 간격을 고르게. meta 줄은 제목 줄 하나만큼 더 차지한다
    const lines = Math.max(2, ...rowCells(r).map((c) => titleLines(c.title, c.draft) + (c.meta ? 1 : 0)));
    lanes.push(ys[r] + TITLE_TOP + lines * ROADMAP_TITLE_LINE + TITLE_GAP);
  }
  const nodes: RoadmapNode[] = cells.map((_, i) => {
    const row = Math.floor(i / ROADMAP_COLS);
    const col = i % ROADMAP_COLS;
    return { index: i, row, col, x: XS[col], y: ys[row] };
  });
  let pathD = "";
  nodes.forEach((p, i) => {
    const prev = nodes[i - 1];
    if (!prev) pathD = `M ${p.x} ${p.y}`;
    else if (p.row === prev.row) pathD += ` L ${p.x} ${p.y}`;
    else {
      const lane = lanes[prev.row];
      pathD += ` A ${ROADMAP_TURN} ${(lane - prev.y) / 2} 0 0 1 ${prev.x} ${lane} L ${p.x} ${lane} A ${ROADMAP_TURN} ${(p.y - lane) / 2} 0 0 0 ${p.x} ${p.y}`;
    }
  });
  // 마지막 줄에 meta 줄까지 4줄이 차면 그만큼 아래를 늘린다 (meta 없는 지도는 그대로)
  const lastLines = rows === 0 ? 0 : Math.max(...rowCells(rows - 1).map((c) => titleLines(c.title, c.draft) + (c.meta ? 1 : 0)));
  const spill = Math.max(0, lastLines - ROADMAP_TITLE_MAX_LINES) * ROADMAP_TITLE_LINE;
  return { width: ROADMAP_WIDTH, height: rows === 0 ? 0 : ys[rows - 1] + BOTTOM + spill, rows, nodes, pathD };
}

/** 다음 레슨 한 편: 이동할 레슨 id 와 제목, 주소를 만들 단원·키워드 */
export type NextLesson = { lessonId: string; title: string; unitId: string; slug: string | null };

/**
 * 지도(stops, 이미 트랙·순서가 정해진 것)에서 지금 레슨 다음의 게시된 레슨. 초안은 건너뛴다.
 * 지금 레슨이 지도에 없거나(다른 트랙) 마지막이면 null.
 */
export function nextLessonOf(stops: RoadmapStop[], lessonId: string): NextLesson | null {
  const at = stops.findIndex((s) => s.lesson.id === lessonId);
  if (at < 0) return null;
  const hit = stops.slice(at + 1).find((s) => s.lesson.status === "published");
  return hit ? { lessonId: hit.lesson.id, title: hit.lesson.title, unitId: hit.lesson.unitId, slug: hit.lesson.slug ?? null } : null;
}
