import { describe, expect, it } from "vitest";
import type { TreeNode } from "@/shared/tree";
import { unitRoundInfo } from "./unit-round-info";

type U = { id: string };
const node = (id: string, children: TreeNode<U>[] = [], depth = 0): TreeNode<U> => ({ id, depth, children });

describe("단원 회독 상태 (시작 화면 배지)", () => {
  it("풀이 기록이 없는 단원은 결과에 없다", () => {
    expect(unitRoundInfo([node("u")], {}, [], {}).size).toBe(0);
  });

  it("모든 문항을 2번 이상 풀었으면 2회독, 회독마다 정답 수", () => {
    const info = unitRoundInfo([node("u")], { u: { 2: { n: 3, correct: 0 }, 3: { n: 1, correct: 0 } } }, [], { u: { 1: { n: 4, correct: 3 }, 2: { n: 4, correct: 4 }, 3: { n: 1, correct: 1 } } }).get("u");
    expect(info).toEqual({
      rounds: 2,
      progressed: 0,
      total: 4,
      perRound: [
        { round: 1, correct: 3, n: 4 },
        { round: 2, correct: 4, n: 4 },
      ],
      partial: null,
    });
  });

  it("한 번도 안 푼 문항(0회)이 있으면 0회독", () => {
    const info = unitRoundInfo([node("u")], { u: { 0: { n: 1, correct: 0 }, 1: { n: 2, correct: 0 } } }, [], {}).get("u");
    expect(info?.rounds).toBe(0);
    expect(info?.perRound).toEqual([]);
  });

  it("단원 전체를 담은 세션만 다음 바퀴 진행으로, 일부만 담은 세션은 partial 로", () => {
    const counts = { u: { 1: { n: 4, correct: 0 } } };
    const whole = unitRoundInfo([node("u")], counts, [{ sessionId: "s1", unitId: "u", covered: 4, answered: 2 }], {}).get("u");
    expect(whole).toMatchObject({ progressed: 2, partial: null });
    const part = unitRoundInfo(
      [node("u")],
      counts,
      [
        { sessionId: "s2", unitId: "u", covered: 2, answered: 1 },
        { sessionId: "s3", unitId: "u", covered: 3, answered: 2 },
      ],
      {},
    ).get("u");
    expect(part).toMatchObject({ progressed: 0, partial: { answered: 2, covered: 3 } });
  });

  it("상위 단원은 하위 단원의 문항·세션 진행을 합친다", () => {
    const tree = [node("p", [node("a", [], 1), node("b", [], 1)])];
    const m = unitRoundInfo(
      tree,
      { a: { 1: { n: 2, correct: 0 } }, b: { 1: { n: 3, correct: 0 } } },
      [
        { sessionId: "s", unitId: "a", covered: 2, answered: 2 },
        { sessionId: "s", unitId: "b", covered: 3, answered: 1 },
      ],
      { a: { 1: { n: 2, correct: 1 } }, b: { 1: { n: 3, correct: 3 } } },
    );
    expect(m.get("p")).toEqual({ rounds: 1, progressed: 3, total: 5, perRound: [{ round: 1, correct: 4, n: 5 }], partial: null });
    expect(m.get("a")).toMatchObject({ rounds: 1, total: 2, progressed: 2 });
  });
});
