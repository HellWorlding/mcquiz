/**
 * 개인 숨기기 (D-053): 사용자가 자기 화면에서 대분류·과목·단원을 숨긴다. 다른 사람 화면·데이터·권한·학습 기록은 그대로.
 * 대상 id 에 외래 키가 없어 대상이 지워져도 무해하다 — 읽을 때 알 수 없는 id 는 그냥 무시한다.
 */
export const HIDDEN_KINDS = ["category", "subject", "unit"] as const;
export type HiddenKind = (typeof HIDDEN_KINDS)[number];
export const isHiddenKind = (v: unknown): v is HiddenKind => typeof v === "string" && (HIDDEN_KINDS as readonly string[]).includes(v);

export type HiddenItem = { kind: HiddenKind; targetId: string; createdAt: string };
export type HiddenSets = { categoryIds: string[]; subjectIds: string[]; unitIds: string[] };

export const EMPTY_HIDDEN: HiddenSets = { categoryIds: [], subjectIds: [], unitIds: [] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** 숨긴 항목 목록 → 종류별 id */
export function groupHidden(items: readonly Pick<HiddenItem, "kind" | "targetId">[]): HiddenSets {
  const out: HiddenSets = { categoryIds: [], subjectIds: [], unitIds: [] };
  for (const i of items) {
    if (i.kind === "category") out.categoryIds.push(i.targetId);
    else if (i.kind === "subject") out.subjectIds.push(i.targetId);
    else out.unitIds.push(i.targetId);
  }
  return out;
}

/** 숨긴 단원과 그 하위 단원 전부(이 단원 목록 안에서). 목록에 없는 id 는 무시한다 */
export function expandHiddenUnits(units: readonly { id: string; parentId: string | null }[], hiddenIds: Iterable<string>): Set<string> {
  const hidden = new Set(hiddenIds);
  const out = new Set<string>();
  if (hidden.size === 0) return out;
  const children = new Map<string, string[]>();
  for (const u of units) if (u.parentId) children.set(u.parentId, [...(children.get(u.parentId) ?? []), u.id]);
  const known = new Set(units.map((u) => u.id));
  const stack = [...hidden].filter((id) => known.has(id));
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return out;
}

/** 숨긴 단원(하위 포함)을 뺀 단원 목록 */
export function withoutHiddenUnits<T extends { id: string; parentId: string | null }>(units: readonly T[], hiddenIds: Iterable<string>): T[] {
  const gone = expandHiddenUnits(units, hiddenIds);
  return gone.size === 0 ? [...units] : units.filter((u) => !gone.has(u.id));
}

/** 단원 트리에서 숨긴 단원(과 그 하위)의 가지를 뺀다 */
export function pruneTree<N extends { id: string; children: N[] }>(nodes: readonly N[], gone: ReadonlySet<string>): N[] {
  if (gone.size === 0) return [...nodes];
  return nodes.filter((n) => !gone.has(n.id)).map((n) => ({ ...n, children: pruneTree(n.children, gone) }));
}

/** 요약 화면에서 숨긴 단원의 칸을 뺀다. 단원을 못 찾은 칸(unitId 없음)은 남긴다 */
export function withoutHiddenSections<V extends { sections: { unitId: string | null }[] }>(view: V, gone: ReadonlySet<string>): V {
  return gone.size === 0 ? view : { ...view, sections: view.sections.filter((s) => !s.unitId || !gone.has(s.unitId)) };
}
