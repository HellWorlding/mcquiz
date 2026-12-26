import { unitLabel } from "@/shared/labels";
import { sortTracks, type KeywordSummary, type Track, type TrackId } from "./lesson";

/**
 * 키워드 요약 화면용 읽기 (mcquiz-summary v1 JSON 모양: {conclusion, units:[{unit_path, keywords:[{term, desc, star, source}], wrap_up}], wrap_up?}).
 * 모양 검증은 반입 조각의 몫이다. 여기서는 아는 모양만 꺼내고 모르는 값은 조용히 버린다(예외를 던지지 않는다).
 */
/** level: 별 단계 (1=★, 2=★★). 없으면 1. level 2 는 star 도 true */
export type SummaryKeyword = { term: string; desc: string; star: boolean; source: string | null; level?: 1 | 2 };
export type SummarySection = {
  /** 화면 앵커 id (단원이 있으면 unit-<id>) */
  anchor: string;
  unitId: string | null;
  /** 단원 경로 라벨 (상위 → 하위) */
  path: string[];
  keywords: SummaryKeyword[];
  wrapUp: string | null;
};
export type SummaryView = { conclusion: string | null; sections: SummarySection[]; wrapUp: string | null; hasDraft: boolean };

/** 단원 정렬·경로 계산에 필요한 만큼만 (catalog 의 Unit 과 같은 이름) */
export type SummaryUnitRef = { id: string; parentId: string | null; no: number | null; title: string; sort: number };

type Part = { path: string[]; keywords: SummaryKeyword[]; wrapUp: string | null };
type Body = { conclusion: string | null; wrapUp: string | null; keywords: SummaryKeyword[]; parts: Part[] };

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** 단원 경로: 배열 또는 "가 > 나" 문자열 */
export function readUnitPath(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/\s*[>›]\s*/) : [];
  return raw.map(text).filter((s): s is string => s !== null);
}

function readKeyword(v: unknown): SummaryKeyword | null {
  const o = obj(v);
  const term = o && text(o.term);
  if (!o || !term) return null;
  const level2 = o.level === 2;
  return { term, desc: text(o.desc) ?? "", star: o.star === true || level2, source: text(o.source), ...(level2 ? { level: 2 as const } : {}) };
}
const readKeywords = (v: unknown): SummaryKeyword[] => list(v).map(readKeyword).filter((k): k is SummaryKeyword => k !== null);

/** 요약 한 행의 body. 모르는 키·모양은 무시한다 */
export function readSummaryBody(body: unknown): Body {
  const o = obj(body) ?? {};
  const parts = list(o.units)
    .map(obj)
    .filter((u): u is Record<string, unknown> => u !== null)
    .map((u) => ({ path: readUnitPath(u.unit_path), keywords: readKeywords(u.keywords), wrapUp: text(u.wrap_up) }));
  return { conclusion: text(o.conclusion), wrapUp: text(o.wrap_up), keywords: readKeywords(o.keywords), parts };
}

/** 단원 트리 순서(부모 → 자식, sort → no)와 각 단원의 경로 라벨 */
export function orderUnits(units: SummaryUnitRef[]): { id: string; path: string[]; titles: string[] }[] {
  const byParent = new Map<string | null, SummaryUnitRef[]>();
  for (const u of units) byParent.set(u.parentId, [...(byParent.get(u.parentId) ?? []), u]);
  const out: { id: string; path: string[]; titles: string[] }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, path: string[], titles: string[]) => {
    const kids = [...(byParent.get(parent) ?? [])].sort((a, b) => a.sort - b.sort || (a.no ?? 0) - (b.no ?? 0) || a.id.localeCompare(b.id));
    for (const u of kids) {
      if (seen.has(u.id)) continue;
      seen.add(u.id);
      const p = [...path, unitLabel(u.no, u.title)];
      const ts = [...titles, u.title];
      out.push({ id: u.id, path: p, titles: ts });
      walk(u.id, p, ts);
    }
  };
  walk(null, [], []);
  return out;
}

/** 보여 줄 트랙: 기본 트랙(null) 행이 있으면 그것, 없으면 순서상 첫 트랙 중 행이 있는 것 */
export function pickSummaryTrack(rows: Pick<KeywordSummary, "trackId">[], tracks: Track[]): TrackId {
  if (rows.length === 0 || rows.some((r) => r.trackId === null)) return null;
  const has = new Set(rows.map((r) => r.trackId));
  return sortTracks(tracks).find((t) => has.has(t.id))?.id ?? rows[0].trackId;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const samePath = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => norm(x) === norm(b[i]));

/**
 * 요약 행들(한 트랙)을 화면 하나로 모은다. 단원 행(unit_id)은 그 단원 칸에, body.units 의 unit_path 는 같은 경로의 단원 칸에 붙인다.
 * 칸은 단원 트리 순서, 단원을 못 찾은 경로는 뒤에 문서 순서대로. 같은 단원은 하나로 합친다.
 */
export function assembleSummaryView(rows: KeywordSummary[], units: SummaryUnitRef[], tracks: Track[] = []): SummaryView {
  const track = pickSummaryTrack(rows, tracks);
  const mine = rows.filter((r) => r.trackId === track);
  const ordered = orderUnits(units);
  const byId = new Map(ordered.map((u, i) => [u.id, { ...u, i }]));
  // 칸마다 라벨 또는 제목 (라벨 규칙이 바뀌어도 옛 경로를 붙인다)
  const segOk = (u: { path: string[]; titles: string[] }, p: string[]) =>
    u.path.length === p.length && p.every((x, i) => norm(x) === norm(u.path[i]) || norm(x) === norm(u.titles[i] ?? ""));
  const findUnit = (path: string[]) =>
    path.length ? (ordered.find((u) => samePath(u.path, path) || samePath(u.titles, path)) ?? ordered.find((u) => segOk(u, path))) : undefined;

  const cells = new Map<string, SummarySection & { order: number }>();
  let extra = 0;
  const add = (unitId: string | null, path: string[], part: Omit<Part, "path">) => {
    if (!part.keywords.length && !part.wrapUp) return;
    const unit = unitId ? byId.get(unitId) : undefined;
    const key = unit ? `unit:${unit.id}` : `path:${path.map(norm).join(">")}`;
    const cell = cells.get(key);
    if (cell) {
      cell.keywords.push(...part.keywords);
      cell.wrapUp = [cell.wrapUp, part.wrapUp].filter(Boolean).join("\n") || null;
      return;
    }
    const order = unit ? unit.i : ordered.length + extra;
    cells.set(key, {
      anchor: unit ? `unit-${unit.id}` : `summary-part-${extra}`,
      unitId: unit?.id ?? null,
      path: unit?.path ?? path,
      keywords: [...part.keywords],
      wrapUp: part.wrapUp,
      order,
    });
    if (!unit) extra++;
  };

  const conclusions: string[] = [];
  const wrapUps: string[] = [];
  for (const r of mine) {
    const b = readSummaryBody(r.body);
    if (b.conclusion) conclusions.push(b.conclusion);
    // 단원 행의 맨 위 keywords·wrap_up 은 그 단원 것, 결론 행(unit_id null)의 wrap_up 은 과목 마무리
    if (r.unitId) add(r.unitId, [], { keywords: b.keywords, wrapUp: b.wrapUp });
    else {
      if (b.wrapUp) wrapUps.push(b.wrapUp);
      if (b.keywords.length) add(null, [], { keywords: b.keywords, wrapUp: null });
    }
    for (const p of b.parts) add(r.unitId && !p.path.length ? r.unitId : (findUnit(p.path)?.id ?? null), p.path, p);
  }
  const sections = [...cells.values()]
    .sort((a, b) => a.order - b.order)
    .map((c): SummarySection => ({ anchor: c.anchor, unitId: c.unitId, path: c.path, keywords: c.keywords, wrapUp: c.wrapUp }));
  return {
    conclusion: conclusions.join("\n\n") || null,
    sections,
    wrapUp: wrapUps.join("\n\n") || null,
    hasDraft: mine.some((r) => r.status === "draft"),
  };
}

/** ★만 보기: ★ 키워드만 남기고, ★ 이 하나도 없는 단원 칸은 뺀다 */
export function starredOnly(sections: SummarySection[]): SummarySection[] {
  return sections.map((s) => ({ ...s, keywords: s.keywords.filter((k) => k.star) })).filter((s) => s.keywords.length > 0);
}
