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

export type SubjectSolvedRow = { subjectId: string; attemptCount: number; weakCount: number };

/**
 * 저장함 과목 선택지: 내가 한 문제라도 푼(풀이 기록이 있는) 과목만 남긴다. 순서는 그대로.
 * 풀이 기록은 없어도 직접 저장한 문항이 있으면(weakCount 에 저장 수가 들어간다) 저장함에 볼 것이 있으므로 남긴다.
 * 모의고사 응시를 시작만 하고 제출하지 않은 과목은 풀이 기록이 없어 빠진다(제출하면 attempts 에 들어간다).
 */
export function solvedSubjectsOnly<T extends { id: string }>(subjects: T[], activity: SubjectSolvedRow[]): T[] {
  const solved = new Set(activity.filter((a) => a.attemptCount > 0 || a.weakCount > 0).map((a) => a.subjectId));
  return subjects.filter((s) => solved.has(s.id));
}
