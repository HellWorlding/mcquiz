import { unitLabel } from "@/shared/labels";
import type { ContentStatus, TrackId } from "./lesson";
import { orderUnits, readSummaryBody, type SummarySection, type SummaryUnitRef } from "./summary";

/**
 * 키워드 요약을 로드맵처럼 두 층으로 본다 (2026-12-26 결정 "로드맵처럼"): 목차 지도(/learn/summary/[id]) → 강 화면(/learn/summary/[id]/unit/[unitId]).
 * 여기는 "목차에 어떤 단원이 어떤 순서로 놓이는지" 와 "강 화면의 이전·다음 강" 을 정하는 순수 함수만 둔다.
 */

/** 본문 없는 요약 행 목록: 어느 단원에 요약이 있는지만 안다 */
export type SummaryIndexRow = { unitId: string | null; trackId: TrackId; status: ContentStatus };

/**
 * 목차 지도의 한 칸 = 숨기지 않은 단원 하나. enabled = 그 단원에 요약이 있다(없으면 흐린 칸, 누를 수 없음).
 * draft = 그 단원 요약이 전부 초안(편집자에게만 보인다). label 은 unitLabel(번호·제목), path 는 위 단원부터의 라벨 경로(마지막이 자기)
 */
export type SummaryMapStop = { id: string; label: string; path: string[]; enabled: boolean; draft: boolean };

/**
 * 요약이 있는 단원과 그 단원 요약이 초안뿐인지: 고른 트랙의 단원 행(unit_id) + 과목 단위 행의 body.units 가 붙은 단원(assembleSummaryView 가 찾은 칸).
 * 과목 단위 칸은 호출한 쪽이 과목 단위 행만 조립해 넘긴다(단원 행 본문은 읽지 않는다). 게시본이 하나라도 있으면 초안이 아니다
 */
export function unitsWithSummary(
  index: SummaryIndexRow[],
  track: TrackId,
  subject: { sections: Pick<SummarySection, "unitId">[]; draft: boolean },
): Map<string, { draft: boolean }> {
  const out = new Map<string, { draft: boolean }>();
  const add = (id: string, draft: boolean) => out.set(id, { draft: (out.get(id)?.draft ?? true) && draft });
  for (const r of index) if (r.unitId && r.trackId === track) add(r.unitId, r.status === "draft");
  for (const s of subject.sections) if (s.unitId) add(s.unitId, subject.draft);
  return out;
}

/** 강 하나의 키워드 수와 그중 ★ 수 (2026-12-26 결정: 목차 지도 칸 아래 "키워드 12 · ★ 3") */
export type SummaryCounts = { keywords: number; starred: number };

/** 본문 없는 요약 행 + 그 행이 자기 단원에 붙이는 키워드·★ 수 (DB 함수 curriculum.summary_unit_counts 한 행) */
export type SummaryCountRow = SummaryIndexRow & SummaryCounts;

/**
 * 요약 행 본문 하나가 자기 단원에 붙이는 키워드·★ 수: body.keywords + 경로(unit_path) 없는 body.units 칸의 keywords.
 * 경로 있는 칸은 다른 단원을 가리킬 수 있어 세지 않는다. readSummaryBody 가 버리는 키워드(term 없음 등)는 세지 않는다.
 * DB 함수 curriculum.summary_unit_counts 와 같은 규칙 — 게스트(guest_summaries 본문)는 서버가 이 함수로 센다
 */
export function countSummaryBody(body: unknown): SummaryCounts {
  const b = readSummaryBody(body);
  const kws = [...b.keywords, ...b.parts.filter((p) => p.path.length === 0).flatMap((p) => p.keywords)];
  return { keywords: kws.length, starred: kws.filter((k) => k.star).length };
}

/**
 * 단원별 키워드·★ 수: 고른 트랙의 단원 행 수(DB 가 센 것) + 과목 단위 행에서 그 단원에 붙은 칸의 키워드(호출한 쪽이 조립한 것).
 * 요약 없는 단원은 결과에 없다
 */
export function unitSummaryCounts(rows: SummaryCountRow[], track: TrackId, subjectSections: Pick<SummarySection, "unitId" | "keywords">[]): Map<string, SummaryCounts> {
  const out = new Map<string, SummaryCounts>();
  const add = (id: string, c: SummaryCounts) => {
    const cur = out.get(id) ?? { keywords: 0, starred: 0 };
    out.set(id, { keywords: cur.keywords + c.keywords, starred: cur.starred + c.starred });
  };
  for (const r of rows) if (r.unitId && r.trackId === track) add(r.unitId, r);
  for (const s of subjectSections) if (s.unitId) add(s.unitId, { keywords: s.keywords.length, starred: s.keywords.filter((k) => k.star).length });
  return out;
}

/**
 * 목차 지도의 칸들. 단원 트리 순서(orderUnits), 숨긴 단원(하위 포함, 호출한 쪽이 펼쳐 준 것, D-053)은 뺀다.
 * 요약 없는 단원도 칸으로 남기되 enabled=false.
 */
export function summaryMapStops(input: { units: SummaryUnitRef[]; hidden: ReadonlySet<string>; withSummary: ReadonlyMap<string, { draft: boolean }> }): SummaryMapStop[] {
  const byId = new Map(input.units.map((u) => [u.id, u]));
  return orderUnits(input.units)
    .filter((u) => !input.hidden.has(u.id))
    .map((u) => {
      const unit = byId.get(u.id)!;
      const has = input.withSummary.get(u.id);
      return { id: u.id, label: unitLabel(unit.no, unit.title), path: u.path, enabled: Boolean(has), draft: has?.draft ?? false };
    });
}

/**
 * 강 화면의 자리: 지금 단원과 이전·다음 강(요약 있는 단원끼리만 잇는다).
 * 지금 단원이 지도에 없거나(모르는 id·숨김) 요약이 없으면 null — 화면은 404 (레슨 화면이 못 읽는 레슨을 404 로 두는 것과 같게)
 */
export function summaryNeighbors(stops: SummaryMapStop[], unitId: string): { at: SummaryMapStop; prev: SummaryMapStop | null; next: SummaryMapStop | null } | null {
  const enabled = stops.filter((s) => s.enabled);
  const i = enabled.findIndex((s) => s.id === unitId);
  if (i < 0) return null;
  return { at: enabled[i], prev: enabled[i - 1] ?? null, next: enabled[i + 1] ?? null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 주소의 단원 id: uuid 모양이면 소문자로(DB 의 uuid 는 소문자), 아니면 null (DB 를 부르지 않고 404) */
export function summaryUnitParam(v: string | string[] | undefined | null): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return s && UUID.test(s) ? s.toLowerCase() : null;
}

/** 키워드 요약 목차(지도) 주소 */
export const summaryMapPath = (subjectId: string) => `/learn/summary/${encodeURIComponent(subjectId)}`;

/** 키워드 요약 강 화면 주소 (레슨 화면 /learn/roadmap/[id]/lesson/[lessonId] 와 같은 모양) */
export const summaryUnitPath = (subjectId: string, unitId: string) => `${summaryMapPath(subjectId)}/unit/${encodeURIComponent(unitId)}`;
