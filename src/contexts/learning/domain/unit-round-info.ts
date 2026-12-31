import type { TreeNode } from "@/shared/tree";
import type { UnitAttemptCounts, UnitProgressRow, UnitRoundScores } from "./types";

/** 단원 한 줄에 보이는 회독 상태 (하위 단원 포함) */
export type UnitRoundInfo = {
  rounds: number;
  /** 다음 회독(rounds+1) 진행: 풀이 기록으로 rounds+1 번 이상 푼 문항 수 */
  progressed: number;
  /** 다음 회독에서 남은 문항 수 = 풀이 수가 rounds 이하인 문항 (남은 문항 풀기 = under rounds+1 과 같은 집합) */
  remaining: number;
  total: number;
  perRound: { round: number; correct: number; n: number }[];
  /** 진행 중 회독(rounds+1)의 정답: 그 회독 풀이(문항별 rounds+1 번째 풀이)의 정답 수 / 푼 수. 푼 수 0 이면 n 0 */
  nextScore: { correct: number; n: number };
  /** 단원 일부만 담은, 끝내지 않은 세션의 진행 (가장 많이 푼 것) */
  partial: { answered: number; covered: number } | null;
};

type Cell = { n: number; correct: number };
type Acc = { hist: Record<number, Cell>; scores: Record<number, Cell>; bySession: Map<string, { covered: number; answered: number }> };

function addCells(into: Record<number, Cell>, from: Record<number, Cell>) {
  for (const [k, v] of Object.entries(from)) {
    const cur = into[+k] ?? { n: 0, correct: 0 };
    into[+k] = { n: cur.n + v.n, correct: cur.correct + v.correct };
  }
}

/**
 * 단원별(하위 포함) 회독 상태.
 * k회독 = 단원의 모든 문항을 k번 이상 풀었다. 다음 회독 진행 p/N 은 풀이 기록으로 센다: rounds+1 번 이상 푼 문항 수.
 * 세션을 끝냈든, 여러 단원을 묶어 풀었든, 틀린 것만 다시 풀었든 채점된 풀이는 모두 진행에 든다.
 * 열린 세션의 답도 채점 풀이로 기록되므로 세션 진행을 따로 더하지 않는다 (세션에만 있고 기록에 없는 답은 빠진 문항으로 남긴다).
 * 단원 일부만 담은 열린 세션은 partial 로 따로 준다 (기록 진행이 0 일 때만 화면에 보인다).
 * 풀이 기록이 없는 단원은 결과에 넣지 않는다.
 */
export function unitRoundInfo<T extends { id: string }>(
  units: TreeNode<T>[],
  attemptCounts: UnitAttemptCounts,
  progress: UnitProgressRow[],
  roundScores: UnitRoundScores,
): Map<string, UnitRoundInfo> {
  const m = new Map<string, UnitRoundInfo>();
  const walk = (n: TreeNode<T>): Acc => {
    const hist: Record<number, Cell> = {};
    addCells(hist, attemptCounts[n.id] ?? {});
    const scores: Record<number, Cell> = {};
    addCells(scores, roundScores[n.id] ?? {});
    const bySession = new Map<string, { covered: number; answered: number }>();
    for (const p of progress) {
      if (p.unitId !== n.id) continue;
      const cur = bySession.get(p.sessionId) ?? { covered: 0, answered: 0 };
      bySession.set(p.sessionId, { covered: cur.covered + p.covered, answered: cur.answered + p.answered });
    }
    for (const c of n.children) {
      const sub = walk(c);
      addCells(hist, sub.hist);
      addCells(scores, sub.scores);
      for (const [sid, v] of sub.bySession) {
        const cur = bySession.get(sid) ?? { covered: 0, answered: 0 };
        bySession.set(sid, { covered: cur.covered + v.covered, answered: cur.answered + v.answered });
      }
    }
    const keys = Object.keys(hist).map(Number).filter((k) => hist[k].n > 0);
    if (keys.length) {
      const total = keys.reduce((s, k) => s + hist[k].n, 0);
      const rounds = Math.min(...keys);
      // 다음 회독에서 남은 것 = 풀이 수가 정확히 rounds 인 문항 (rounds 가 최소라 그 아래는 없다)
      const remaining = hist[rounds].n;
      const progressed = total - remaining;
      // 단원 일부만 담은 세션(10문항만 골라 풀기 등)의 진행도: 회독으로 치지는 않지만 "일부 3/10" 으로 보여 준다
      let partial: UnitRoundInfo["partial"] = null;
      for (const v of bySession.values()) {
        if (v.covered < total && v.answered > 0 && (!partial || v.answered > partial.answered)) partial = { answered: v.answered, covered: v.covered };
      }
      // 완료된 회독 1..rounds 각각의 정답 수 (i번째 풀이 기준)
      const perRound = Array.from({ length: rounds }, (_, i) => ({ round: i + 1, correct: scores[i + 1]?.correct ?? 0, n: total }));
      const next = scores[rounds + 1];
      const nextScore = { correct: next?.correct ?? 0, n: next?.n ?? 0 };
      m.set(n.id, { rounds, progressed, remaining, total, perRound, nextScore, partial });
    }
    return { hist, scores, bySession };
  };
  units.forEach(walk);
  return m;
}
