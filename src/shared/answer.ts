/**
 * 채점 (복수 정답 Q-25 A, PRD-multi-answer MA12·MA13). 공유 커널: catalog·learning 이 같은 함수를 쓴다.
 * 고른 선지 집합이 정답 집합과 정확히 같을 때만 정답.
 * - 정답 없는 문항(정답 수 0) → null (미채점, MA13)
 * - 고른 선지가 없음 → null (헷갈림만 누른 풀이처럼 채점하지 않음, MA5). 모의고사의 "안 푼 문항 = 오답"(MA15)은 모의고사 쪽이 정한다
 * - 같은 ord 를 여러 번 고른 것은 한 번으로 본다(집합 비교)
 * DB 의 learning.record_attempt 가 같은 규칙으로 채점한다.
 */
export function gradeSelection(correct: readonly number[], selected: readonly number[]): boolean | null {
  const want = new Set(correct);
  const got = new Set(selected);
  if (want.size === 0 || got.size === 0) return null;
  if (want.size !== got.size) return false;
  for (const o of got) if (!want.has(o)) return false;
  return true;
}
