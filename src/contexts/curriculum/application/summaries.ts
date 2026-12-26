import { err, ok, type Result } from "@/shared/result";
import type { KeywordSummary, Track } from "../domain/lesson";
import { assembleSummaryView, pickSummaryTrack, type SummaryUnitRef, type SummaryView } from "../domain/summary";
import { chooseSummaryUnit, viewOfChoice, type SummaryIndexRow, type SummaryUnitChoice } from "../domain/summary-unit";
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

/** 1강씩 보기 화면 한 장: 고른 단원의 요약(과 기본 화면이면 과목 단위 내용), 고르기 줄, 인쇄 링크를 낼지 */
export type SummaryUnitPage = { view: SummaryView; choice: SummaryUnitChoice; printable: boolean };

export type SummaryUnitInput = {
  subjectId: string;
  /** 단원 목록(catalog 공개 API 가 준 것). 읽는 중인 promise 를 그대로 받아 요약 읽기와 함께 기다린다 */
  units: SummaryUnitRef[] | PromiseLike<SummaryUnitRef[]>;
  /** 내가 숨긴 단원 id (하위 포함, learning 이 준 것, D-053) */
  hidden: ReadonlySet<string> | PromiseLike<ReadonlySet<string>>;
  /** 주소의 ?unit= (없으면 null) */
  requested: string | null;
};

/** 요약 행을 어디서 읽는지만 다른 두 경로(로그인·게스트)의 공통 모양 */
type SummarySource = {
  index(): Promise<SummaryIndexRow[]>;
  rows(pick: { unitId: string | null; subjectLevel: boolean }): Promise<KeywordSummary[]>;
  tracks(): Promise<Track[]>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 1강씩 보기 조립. 첫 묶음: 본문 없는 행 목록 + 트랙 + (과목 단위 행 + 요청한 단원 행) + 단원 목록 + 숨긴 단원을 함께 읽는다.
 * 요청이 없거나 쓸 수 없어 다른 단원으로 돌아가면 그 단원 행 하나만 더 읽는다.
 * 과목 단위 행(unit_id null)의 body.units 칸이 어느 단원에 붙는지는 그 행 본문을 읽어야 알므로 과목 단위 행은 늘 읽는다.
 */
async function buildSummaryUnitPage(src: SummarySource, input: SummaryUnitInput): Promise<SummaryUnitPage> {
  // ?unit= 검사·정규화는 여기 한 곳(저장소는 필터 문자열 안전 때문에 따로 확인한다). DB 의 uuid 는 소문자라 대문자 주소도 같은 단원으로 맞춘다
  const requested = input.requested && UUID.test(input.requested) ? input.requested.toLowerCase() : null;
  const [index, tracks, first, units, hidden] = await Promise.all([
    src.index(),
    src.tracks(),
    src.rows({ unitId: requested, subjectLevel: true }),
    input.units,
    input.hidden,
  ]);
  const track = pickSummaryTrack(index, tracks);
  const mine = index.filter((r) => r.trackId === track);
  const ofTrack = (rows: KeywordSummary[]) => rows.filter((r) => r.trackId === track);
  const subjectRows = ofTrack(first).filter((r) => r.unitId === null);
  const subjectView = assembleSummaryView(subjectRows, units);
  const withSummary = new Set<string>();
  for (const r of mine) if (r.unitId) withSummary.add(r.unitId);
  for (const s of subjectView.sections) if (s.unitId) withSummary.add(s.unitId);

  const choice = chooseSummaryUnit({ units, hidden, withSummary, requested });
  let rows = ofTrack(first).filter((r) => r.unitId === null || r.unitId === choice.selected);
  if (choice.selected && choice.selected !== requested && mine.some((r) => r.unitId === choice.selected)) {
    rows = [...subjectRows, ...ofTrack(await src.rows({ unitId: choice.selected, subjectLevel: false }))];
  }
  const view = viewOfChoice({ ...assembleSummaryView(rows, units), hasDraft: mine.some((r) => r.status === "draft") }, choice);
  const printable = Boolean(choice.selected || subjectView.conclusion || subjectView.wrapUp || subjectView.sections.some((s) => !s.unitId));
  return { view, choice, printable };
}

/** 키워드 요약 1강씩 보기 (2026-12-26 결정). 게시 거름·과목 권한은 RLS 가 한다 */
export async function getSummaryUnitPage(deps: CurriculumDeps, input: SummaryUnitInput): Promise<Result<SummaryUnitPage>> {
  if (!deps.user) return err("로그인이 필요합니다.");
  const { subjectId } = input;
  try {
    return ok(
      await buildSummaryUnitPage(
        { index: () => deps.summaries.listIndex(subjectId), rows: (pick) => deps.summaries.listSome(subjectId, pick), tracks: () => deps.tracks.list(subjectId) },
        input,
      ),
    );
  } catch (e) {
    console.error("curriculum: 요약 읽기 실패", e instanceof Error ? e.message : e);
    return err("요약을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
}

/**
 * 게스트(비로그인) 1강씩 보기: 공개 과목의 게시 요약을 DB 함수(guest_summaries)로 한 번 읽고 고른 단원만 화면에 넘긴다.
 * (단원별로 거르는 게스트 함수는 아직 없다 — 서버에서 한 번 읽을 뿐 브라우저로는 한 단원만 간다)
 */
export async function getGuestSummaryUnitPage(deps: Pick<CurriculumDeps, "summaries">, input: SummaryUnitInput): Promise<Result<SummaryUnitPage>> {
  let all: Promise<KeywordSummary[]> | null = null;
  const load = () => (all ??= deps.summaries.listGuest(input.subjectId));
  try {
    return ok(
      await buildSummaryUnitPage(
        {
          index: async () => (await load()).map((r) => ({ unitId: r.unitId, trackId: r.trackId, status: r.status })),
          rows: async ({ unitId, subjectLevel }) => (await load()).filter((r) => (r.unitId === null ? subjectLevel : r.unitId === unitId)),
          tracks: async () => [],
        },
        input,
      ),
    );
  } catch {
    return err("요약을 읽지 못했습니다.");
  }
}
