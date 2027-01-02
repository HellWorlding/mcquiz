/**
 * 문제 풀기 시작 화면의 단원 체크 규칙.
 * - 상위를 켜면 하위 전체가 켜진다.
 * - 하위 하나를 끄면 그 위 단원들도 꺼진다(일부만 고른 상태). 상위가 켜진 채 남으면 "상위 = 전부" 로 세어
 *   끈 하위 문항까지 불려 온다(2027-01-02 버그).
 * - 하위를 켜서 형제가 모두 켜지면 상위도 다시 켜진다.
 */
type Node = { id: string; children: Node[] };

function pathTo(roots: readonly Node[], id: string): Node[] | null {
  for (const n of roots) {
    if (n.id === id) return [n];
    const rest = pathTo(n.children, id);
    if (rest) return [n, ...rest];
  }
  return null;
}

function subtree(n: Node): string[] {
  return [n.id, ...n.children.flatMap(subtree)];
}

export function toggleUnitSelection(roots: readonly Node[], selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  const path = pathTo(roots, id);
  if (!path) return next;
  const node = path[path.length - 1];
  const ancestors = path.slice(0, -1).reverse(); // 가까운 위부터
  if (next.has(id)) {
    for (const x of subtree(node)) next.delete(x);
    for (const a of ancestors) next.delete(a.id);
  } else {
    for (const x of subtree(node)) next.add(x);
    for (const a of ancestors) {
      if (!a.children.every((c) => next.has(c.id))) break;
      next.add(a.id);
    }
  }
  return next;
}

/** 자신은 꺼져 있지만 아래에 켜진 단원이 있는 단원 (체크박스의 "일부" 표시) */
export function partialUnitIds(roots: readonly Node[], selected: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const walk = (n: Node): boolean => {
    let any = false;
    for (const c of n.children) if (walk(c)) any = true;
    if (!selected.has(n.id) && any) out.add(n.id);
    return any || selected.has(n.id);
  };
  roots.forEach(walk);
  return out;
}
