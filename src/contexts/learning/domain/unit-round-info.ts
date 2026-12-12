import type { TreeNode } from "@/shared/tree";
import type { UnitAttemptCounts, UnitProgressRow, UnitRoundScores } from "./types";

/** 단원 한 줄에 보이는 회독 상태 (하위 단원 포함) */
export type UnitRoundInfo = {
  rounds: number;
  progressed: number;
  total: number;
  perRound: { round: number; correct: number; n: number }[];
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
 * k회독 = 단원의 모든 문항을 k번 이상 풀었다. 다음 바퀴 p/N 은 "단원 전체를 담은, 끝내지 않은 세션"의 진행만 센다.
 * (틀린 것만 다시 풀기 같은 부분 풀이는 회독 진행으로 치지 않는다 → "3회독 중 1/20" 이 남는 현상 방지)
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
      let progressed = 0;
      // 단원 일부만 담은 세션(10문항만 골라 풀기 등)의 진행도: 회독으로 치지는 않지만 "일부 3/10" 으로 보여 준다
      let partial: UnitRoundInfo["partial"] = null;
      for (const v of bySession.values()) {
        if (v.covered >= total) {
          if (v.answered > progressed) progressed = v.answered;
        } else if (v.answered > 0 && (!partial || v.answered > partial.answered)) partial = { answered: v.answered, covered: v.covered };
      }
      // 완료된 회독 1..rounds 각각의 정답 수 (i번째 풀이 기준)
      const perRound = Array.from({ length: rounds }, (_, i) => ({ round: i + 1, correct: scores[i + 1]?.correct ?? 0, n: total }));
      m.set(n.id, { rounds, progressed: Math.min(progressed, total), total, perRound, partial });
    }
    return { hist, scores, bySession };
  };
  units.forEach(walk);
  return m;
}
