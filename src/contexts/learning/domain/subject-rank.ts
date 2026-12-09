export type SubjectActivityRow = { subjectId: string; weakCount: number; lastAt: string | null };

/** 과목을 최근 활동 우선으로: lastAt 내림차순(없으면 맨 뒤) → weakCount 내림차순 → createdAt 오름차순. 입력은 바꾸지 않는다 */
export function rankSubjectsByActivity<T extends { id: string; createdAt: string }>(subjects: T[], activity: SubjectActivityRow[]): T[] {
  const act = new Map(activity.map((a) => [a.subjectId, a]));
  // 날짜가 없거나 읽을 수 없으면(NaN) 맨 뒤 — 비교가 일관되게
  const time = (v: string | null | undefined) => {
    const t = v ? new Date(v).getTime() : Number.NaN;
    return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
  };
  return [...subjects].sort((a, b) => {
    const x = act.get(a.id), y = act.get(b.id);
    const tx = time(x?.lastAt), ty = time(y?.lastAt);
    if (tx !== ty) return tx > ty ? -1 : 1;
    return (y?.weakCount ?? 0) - (x?.weakCount ?? 0) || a.createdAt.localeCompare(b.createdAt);
  });
}
