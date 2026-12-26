import { err, ok, type Result } from "@/shared/result";
import type { KeywordSummary, Track } from "../domain/lesson";
import { assembleSummaryView, pickSummaryTrack, type SummarySection, type SummaryUnitRef, type SummaryView } from "../domain/summary";
import {
  countSummaryBody, splitUnitRowPaths, summaryMapStops, summaryNeighbors, summaryUnitParam, unitSummaryCounts, unitsWithSummary,
  type SummaryCountRow, type SummaryCounts, type SummaryIndexRow, type SummaryMapStop,
} from "../domain/summary-unit";
import type { CurriculumDeps } from "./ports";

/** 키워드 요약 화면: 과목의 요약 행과 트랙을 읽어 한 화면으로 모은다. 게시 거름·과목 권한은 RLS 가 한다 */
export async function getSummaryView(deps: CurriculumDeps, input: { subjectId: string; units: SummaryUnitRef[] }): Promise<Result<SummaryView>> {
  if (!deps.user) return err("로그인이 필요합니다.");
  try {
    const [rows, tracks] = await Promise.all([deps.summaries.list(input.subjectId), deps.tracks.list(input.subjectId)]);
    return ok(assembleSummaryView(rows, input.units, tracks));
  } catch (e) {
    console.error("curriculum: 요약 읽기 실패", e instanceof Error ? e.message : e);
    return err("요약을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
}

/**
 * 게스트(비로그인) 키워드 요약 화면: 공개 과목의 게시 요약만 DB 함수(guest_summaries)가 돌려준다. 거름은 SQL 안에서 끝난다.
 * 트랙 표는 anon 에 열려 있지 않으므로 트랙 순서 없이(기본 트랙 행이 있으면 그것, 없으면 첫 행의 트랙) 고른다
 */
export async function getGuestSummaryView(deps: Pick<CurriculumDeps, "summaries">, input: { subjectId: string; units: SummaryUnitRef[] }): Promise<Result<SummaryView>> {
  try {
    return ok(assembleSummaryView(await deps.summaries.listGuest(input.subjectId), input.units, []));
  } catch {
    return err("요약을 읽지 못했습니다.");
  }
}

/**
 * 키워드 요약 목차(지도) 한 장 (2026-12-26 결정 "로드맵처럼"): 단원 칸들과 과목 단위 결론·마무리.
 * extras = 과목 단위 행(또는 단원 행의 경로 칸)에 있지만 단원을 찾지 못한 칸(경로가 안 맞는 body.units, 맨 위 keywords).
 * 단원 행 본문은 body.units 가 있는 행(보통 0행)만 읽는다
 */
export type SummaryMapPage = {
  conclusion: string | null;
  wrapUp: string | null;
  extras: SummarySection[];
  /** counts = 그 강의 키워드·★ 수 (요약 없는 칸은 null) */
  stops: SummaryMapPageStop[];
  hasDraft: boolean;
  /** 인쇄할 것이 있는가 (요약 있는 단원·결론·마무리·단원 못 찾은 칸 중 하나라도) */
  printable: boolean;
};

/** 목차 지도 칸 + 키워드·★ 수 (2026-12-26 결정). 요약 없는 칸은 counts null */
export type SummaryMapPageStop = SummaryMapStop & { counts: SummaryCounts | null };

/** 강 화면 한 장: 그 단원의 키워드 칸(보통 하나)과 이전·다음 강. 과목 결론·마무리는 목차에만 */
export type SummaryUnitPage = {
  unit: SummaryMapStop;
  sections: SummarySection[];
  hasDraft: boolean;
  prev: SummaryMapStop | null;
  next: SummaryMapStop | null;
};

export type SummaryMapInput = {
  subjectId: string;
  /** 단원 목록(catalog 공개 API 가 준 것). 읽는 중인 promise 를 그대로 받아 요약 읽기와 함께 기다린다 */
  units: SummaryUnitRef[] | PromiseLike<SummaryUnitRef[]>;
  /** 내가 숨긴 단원 id (하위 포함, learning 이 준 것, D-053) */
  hidden: ReadonlySet<string> | PromiseLike<ReadonlySet<string>>;
};
export type SummaryUnitInput = SummaryMapInput & { /** 주소의 단원 id (검사·소문자 맞춤은 여기서) */ unitId: string };

/** 요약 행을 어디서 읽는지만 다른 두 경로(로그인·게스트)의 공통 모양 */
type SummarySource = {
  /** 본문 없는 행 목록 (강 화면용) */
  index(): Promise<SummaryIndexRow[]>;
  /** 본문 없는 행 목록 + 행마다 키워드·★ 수 (목차용) */
  counts(): Promise<SummaryCountRow[]>;
  /** 본문 포함, 과목 단위 행(unit_id null, subjectLevel 일 때)과 unitId 단원의 행만 */
  rows(pick: { unitId: string | null; subjectLevel: boolean }): Promise<KeywordSummary[]>;
  /** 본문 포함, body.units 가 있는 단원 행만 (경로 칸이 다른 단원을 가리킬 수 있다, splitUnitRowPaths). 반입기는 만들지 않아 보통 0행 */
  pathRows(): Promise<KeywordSummary[]>;
  tracks(): Promise<Track[]>;
};

/**
 * 목차와 강 화면이 같이 쓰는 첫 묶음: 본문 없는 행 목록(목차는 수 포함, readIndex) + 트랙 + 본문 행(과목 단위 행, 강 화면이면 그 단원 행)
 * + body.units 가 있는 단원 행 + 단원 목록 + 숨긴 단원을 함께 읽는다.
 * 과목 단위 행은 늘 읽는다 — 결론·마무리가 거기 있고, 과목 전체 요약(body.units)이 어느 단원에 붙는지 그 행을 봐야 안다.
 * 단원 행의 경로 칸(unit_path 있는 body.units)도 다른 단원을 가리킬 수 있어 같은 까닭으로 읽는다(routed, 예전 화면이 과목 전체를 조립하던 것과 같게).
 * (단원별로 넣은 과목은 과목 단위 행이 없거나 결론만 있어 가볍고, 경로 칸 있는 단원 행은 반입기가 만들지 않아 보통 없다)
 */
async function readSummaryLayout<R extends SummaryIndexRow>(readIndex: () => Promise<R[]>, src: SummarySource, input: SummaryMapInput, unitId: string | null) {
  const [index, tracks, rows, withParts, units, hidden] = await Promise.all([readIndex(), src.tracks(), src.rows({ unitId, subjectLevel: true }), src.pathRows(), input.units, input.hidden]);
  const track = pickSummaryTrack(index, tracks);
  const mine = rows.filter((r) => r.trackId === track);
  const subjectRows = mine.filter((r) => r.unitId === null);
  const routed = withParts.filter((r) => r.trackId === track && r.unitId !== null).flatMap((r) => splitUnitRowPaths(r).routed ?? []);
  const subjectSections = assembleSummaryView(subjectRows, units).sections;
  /** 경로 칸 있는 단원 행마다 그 칸이 붙는 곳과 초안 여부 */
  const routedGroups = routed.map((r) => ({ sections: assembleSummaryView([r], units).sections, draft: r.status === "draft" }));
  /** 과목 단위 행 + 단원 행의 경로 칸을 한 화면으로 (결론·마무리는 과목 단위 행에만 있다) */
  const layoutView = assembleSummaryView([...subjectRows, ...routed], units);
  const subjectDraft = subjectRows.length > 0 && subjectRows.every((r) => r.status === "draft");
  const withSummary = unitsWithSummary(index, track, { sections: subjectSections, draft: subjectDraft }, ...routedGroups);
  const stops = summaryMapStops({ units, hidden, withSummary });
  return { index, track, mine, subjectRows, subjectSections, routed, routedGroups, layoutView, units, stops };
}

async function buildSummaryMap(src: SummarySource, input: SummaryMapInput): Promise<SummaryMapPage> {
  const { index, track, layoutView, stops } = await readSummaryLayout(() => src.counts(), src, input, null);
  const extras = layoutView.sections.filter((s) => !s.unitId);
  // DB 함수는 경로 칸을 세지 않으므로 과목 단위 행·단원 행의 경로 칸은 조립한 칸으로 더한다
  const counts = unitSummaryCounts(index, track, layoutView.sections);
  return {
    conclusion: layoutView.conclusion,
    wrapUp: layoutView.wrapUp,
    extras,
    stops: stops.map((s) => ({ ...s, counts: s.enabled ? (counts.get(s.id) ?? { keywords: 0, starred: 0 }) : null })),
    hasDraft: index.some((r) => r.trackId === track && r.status === "draft"),
    printable: Boolean(stops.some((s) => s.enabled) || layoutView.conclusion || layoutView.wrapUp || extras.length),
  };
}

async function buildSummaryUnit(src: SummarySource, input: SummaryUnitInput): Promise<SummaryUnitPage | null> {
  const id = summaryUnitParam(input.unitId);
  if (!id) return null;
  const { mine, subjectRows, subjectSections, routed, routedGroups, units, stops } = await readSummaryLayout(() => src.index(), src, input, id);
  const at = summaryNeighbors(stops, id);
  if (!at) return null;
  // 그 단원 행의 경로 칸은 routed 로 이미 들어 있으므로 빼고 합친다 (한 칸이 두 번 나오지 않게)
  const unitRows = mine.filter((r) => r.unitId === id).map((r) => splitUnitRowPaths(r).own);
  const sections = assembleSummaryView([...subjectRows, ...unitRows, ...routed], units).sections.filter((s) => s.unitId === id);
  // 목록(index)을 읽은 뒤 본문을 읽기 전에 그 단원의 유일한 요약 행이 지워졌으면 빈 화면 대신 404 (요약 없는 단원은 404 와 같게)
  if (!sections.length) return null;
  const fromSubject = subjectSections.some((s) => s.unitId === id);
  return {
    unit: at.at,
    sections,
    hasDraft:
      unitRows.some((r) => r.status === "draft") ||
      (fromSubject && subjectRows.some((r) => r.status === "draft")) ||
      routedGroups.some((g) => g.draft && g.sections.some((s) => s.unitId === id)),
    prev: at.prev,
    next: at.next,
  };
}

const sessionSource = (deps: CurriculumDeps, subjectId: string): SummarySource => ({
  index: () => deps.summaries.listIndex(subjectId),
  counts: () => deps.summaries.listCounts(subjectId),
  rows: (pick) => deps.summaries.listSome(subjectId, pick),
  pathRows: () => deps.summaries.listWithUnitParts(subjectId),
  tracks: () => deps.tracks.list(subjectId),
});

/**
 * 게스트(비로그인) 경로: 공개 과목의 게시 요약을 DB 함수(guest_summaries)로 한 번 읽고 서버에서 거른다.
 * 단원별로 거르거나 본문 없이 목록만 주는 게스트 함수는 아직 없다 — 서버에서 과목 전체를 한 번 읽을 뿐 브라우저로는 고른 것만 간다.
 * 트랙 표는 anon 에 열려 있지 않으므로 트랙 순서 없이 고른다(pickSummaryTrack)
 */
function guestSource(deps: Pick<CurriculumDeps, "summaries">, subjectId: string): SummarySource {
  let all: Promise<KeywordSummary[]> | null = null;
  const load = () => (all ??= deps.summaries.listGuest(subjectId));
  return {
    index: async () => (await load()).map((r) => ({ unitId: r.unitId, trackId: r.trackId, status: r.status })),
    // 게스트 함수는 본문을 주므로 수는 서버가 DB 함수와 같은 규칙(countSummaryBody)으로 센다
    counts: async () => (await load()).map((r) => ({ unitId: r.unitId, trackId: r.trackId, status: r.status, ...countSummaryBody(r.body) })),
    rows: async ({ unitId, subjectLevel }) => (await load()).filter((r) => (r.unitId === null ? subjectLevel : r.unitId === unitId)),
    pathRows: async () => (await load()).filter((r) => splitUnitRowPaths(r).routed !== null),
    tracks: async () => [],
  };
}

/** 키워드 요약 목차(지도). 게시 거름·과목 권한은 RLS 가 한다 */
export async function getSummaryMap(deps: CurriculumDeps, input: SummaryMapInput): Promise<Result<SummaryMapPage>> {
  if (!deps.user) return err("로그인이 필요합니다.");
  try {
    return ok(await buildSummaryMap(sessionSource(deps, input.subjectId), input));
  } catch (e) {
    console.error("curriculum: 요약 목차 읽기 실패", e instanceof Error ? e.message : e);
    return err("요약을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
}

/** 게스트 키워드 요약 목차: 공개 과목의 게시 요약만(guest_summaries) */
export async function getGuestSummaryMap(deps: Pick<CurriculumDeps, "summaries">, input: SummaryMapInput): Promise<Result<SummaryMapPage>> {
  try {
    return ok(await buildSummaryMap(guestSource(deps, input.subjectId), input));
  } catch {
    return err("요약을 읽지 못했습니다.");
  }
}

/**
 * 키워드 요약 강 화면 한 장. data 가 null 이면 볼 수 없는 단원(uuid 아님·모르는 id·숨김·요약 없음·학습자에게 초안뿐) → 화면은 404.
 * 게시 거름·과목 권한은 RLS 가 한다
 */
export async function getSummaryUnit(deps: CurriculumDeps, input: SummaryUnitInput): Promise<Result<SummaryUnitPage | null>> {
  if (!deps.user) return err("로그인이 필요합니다.");
  try {
    return ok(await buildSummaryUnit(sessionSource(deps, input.subjectId), input));
  } catch (e) {
    console.error("curriculum: 요약 강 읽기 실패", e instanceof Error ? e.message : e);
    return err("요약을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
}

/** 게스트 키워드 요약 강 화면: 과목 전체 게시 요약(guest_summaries)을 서버에서 한 단원으로 거른다 */
export async function getGuestSummaryUnit(deps: Pick<CurriculumDeps, "summaries">, input: SummaryUnitInput): Promise<Result<SummaryUnitPage | null>> {
  try {
    return ok(await buildSummaryUnit(guestSource(deps, input.subjectId), input));
  } catch {
    return err("요약을 읽지 못했습니다.");
  }
}
