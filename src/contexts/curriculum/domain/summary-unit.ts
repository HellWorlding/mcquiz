import { unitLabel } from "@/shared/labels";
import type { ContentStatus, TrackId } from "./lesson";
import { orderUnits, type SummaryUnitRef, type SummaryView } from "./summary";

/**
 * 키워드 요약을 1강씩 보기 (2026-12-26 결정): 화면은 고른 단원 하나의 요약만 읽고 그린다.
 * 여기는 "어느 단원을 보여 줄지" 와 "단원 고르기 줄" 을 정하는 순수 함수만 둔다.
 */

/** 본문 없는 요약 행 목록: 어느 단원에 요약이 있는지만 안다 */
export type SummaryIndexRow = { unitId: string | null; trackId: TrackId; status: ContentStatus };

/** 단원 고르기 줄의 한 칸. enabled = 그 단원에 요약이 있다 */
export type SummaryPickItem = { id: string; label: string; enabled: boolean };

export type SummaryUnitChoice = {
  /** 고르기 줄 (요약 있는 단원이 둘 이상일 때만 채운다. 하나 이하면 빈 배열 = 예전처럼 한 화면) */
  items: SummaryPickItem[];
  /** 보여 줄 단원. 요약 있는 단원이 없으면 null */
  selected: string | null;
  /** 과목 단위 결론·마무리·단원 못 찾은 칸을 이 화면에 함께 보이는가 (기본 화면 = 첫 단원) */
  subjectLevel: boolean;
  prev: SummaryPickItem | null;
  next: SummaryPickItem | null;
};

/**
 * 보여 줄 단원 고르기. 단원은 트리 순서(orderUnits), 숨긴 단원(하위 포함, 호출한 쪽이 펼쳐 준 것)은 줄에서 뺀다.
 * 요청한 단원(?unit=)이 숨겼거나 요약이 없거나 모르는 id 면 기본(요약 있는 첫 단원)으로 돌아간다.
 * 이전·다음은 요약 있는 단원끼리만 잇는다.
 */
export function chooseSummaryUnit(input: {
  units: SummaryUnitRef[];
  hidden: ReadonlySet<string>;
  withSummary: ReadonlySet<string>;
  requested: string | null;
}): SummaryUnitChoice {
  const byId = new Map(input.units.map((u) => [u.id, u]));
  const all: SummaryPickItem[] = orderUnits(input.units)
    .filter((u) => !input.hidden.has(u.id))
    .map((u) => {
      const unit = byId.get(u.id)!;
      return { id: u.id, label: unitLabel(unit.no, unit.title), enabled: input.withSummary.has(u.id) };
    });
  const enabled = all.filter((i) => i.enabled);
  const first = enabled[0] ?? null;
  const at = input.requested ? enabled.findIndex((i) => i.id === input.requested) : -1;
  const index = at >= 0 ? at : first ? 0 : -1;
  const selected = index >= 0 ? enabled[index] : null;
  return {
    items: enabled.length > 1 ? all : [],
    selected: selected?.id ?? null,
    subjectLevel: index <= 0,
    prev: index > 0 ? enabled[index - 1] : null,
    next: index >= 0 && index < enabled.length - 1 ? enabled[index + 1] : null,
  };
}

/** 고른 단원(과 기본 화면이면 과목 단위 내용)만 남긴다. 다른 단원 칸은 뺀다 */
export function viewOfChoice(view: SummaryView, choice: Pick<SummaryUnitChoice, "selected" | "subjectLevel">): SummaryView {
  return {
    conclusion: choice.subjectLevel ? view.conclusion : null,
    wrapUp: choice.subjectLevel ? view.wrapUp : null,
    sections: view.sections.filter((s) => (s.unitId ? s.unitId === choice.selected : choice.subjectLevel)),
    hasDraft: view.hasDraft,
  };
}

/** 키워드 요약 화면 주소. unitId 가 없으면 기본 화면 */
export const summaryUnitPath = (subjectId: string, unitId?: string | null) =>
  `/learn/summary/${encodeURIComponent(subjectId)}${unitId ? `?unit=${encodeURIComponent(unitId)}` : ""}`;
