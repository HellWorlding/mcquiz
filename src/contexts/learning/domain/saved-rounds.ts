/** 모의고사 전용 과목의 저장함: 문항을 회차(세트)별로 묶는다. 순수 함수 */

export type RoundSet = { id: string; title: string; createdAt: string };

export const UNASSIGNED_ROUND = "__none__";

export type RoundGroup<T> = { key: string; label: string; sort: number; items: T[] };

/** 회차 번호: 제목의 "(\d+)회" (없으면 null) */
export function roundNumber(title: string): number | null {
  const m = /(\d+)\s*회/.exec(title);
  return m ? Number(m[1]) : null;
}

/** 세트를 회차 순으로: 번호 있는 것(번호순) → 번호 없는 것(createdAt 순) */
export function sortRoundSets<S extends RoundSet>(sets: S[]): S[] {
  return [...sets].sort((a, b) => {
    const na = roundNumber(a.title);
    const nb = roundNumber(b.title);
    if (na !== null && nb !== null && na !== nb) return na - nb;
    if (na !== null && nb === null) return -1;
    if (na === null && nb !== null) return 1;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * 항목을 회차별 묶음으로. 묶음은 회차 순, 세트 없는(또는 목록에 없는) 문항은 맨 뒤 `unassignedLabel` 묶음.
 * 묶음 안은 세트 안 번호(ord) 순. 항목이 없는 회차는 만들지 않는다.
 */
export function groupByExamRound<T>(
  items: T[],
  setIdOf: (it: T) => string | null,
  ordOf: (it: T) => number,
  sets: RoundSet[],
  unassignedLabel: string,
): RoundGroup<T>[] {
  const ordered = sortRoundSets(sets);
  const known = new Map(ordered.map((s, i) => [s.id, i]));
  const buckets = new Map<string, T[]>();
  for (const it of items) {
    const sid = setIdOf(it);
    const key = sid && known.has(sid) ? sid : UNASSIGNED_ROUND;
    const b = buckets.get(key) ?? [];
    b.push(it);
    buckets.set(key, b);
  }
  const byOrd = (arr: T[]) => [...arr].sort((a, b) => ordOf(a) - ordOf(b));
  const groups: RoundGroup<T>[] = [];
  for (const s of ordered) {
    const b = buckets.get(s.id);
    if (b) groups.push({ key: s.id, label: s.title, sort: known.get(s.id)!, items: byOrd(b) });
  }
  const rest = buckets.get(UNASSIGNED_ROUND);
  if (rest) groups.push({ key: UNASSIGNED_ROUND, label: unassignedLabel, sort: 99999, items: byOrd(rest) });
  return groups;
}
