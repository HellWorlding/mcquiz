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
      progressed: 1,
      remaining: 3,
      total: 4,
      perRound: [
        { round: 1, correct: 3, n: 4 },
        { round: 2, correct: 4, n: 4 },
      ],
      nextScore: { correct: 1, n: 1 },
      partial: null,
    });
  });

  it("한 번도 안 푼 문항(0회)이 있으면 0회독", () => {
    const info = unitRoundInfo([node("u")], { u: { 0: { n: 1, correct: 0 }, 1: { n: 2, correct: 0 } } }, [], {}).get("u");
    expect(info?.rounds).toBe(0);
    expect(info?.perRound).toEqual([]);
  });

  it("18문항 중 17문항만 채점 기록 → 0회독, 1회독 중 17/18 · 남은 1 (세션을 끝냈어도)", () => {
    const info = unitRoundInfo([node("u")], { u: { 0: { n: 1, correct: 0 }, 1: { n: 17, correct: 0 } } }, [], { u: { 1: { n: 17, correct: 15 } } }).get("u");
    expect(info).toMatchObject({ rounds: 0, progressed: 17, remaining: 1, total: 18, perRound: [], partial: null });
  });

  it("1회독을 마치고 2회독 6문항 → 2회독 중 6/18 · 남은 12 (여러 단원을 묶어 풀었든 틀린 것만 다시 풀었든)", () => {
    const info = unitRoundInfo([node("u")], { u: { 1: { n: 12, correct: 0 }, 2: { n: 5, correct: 0 }, 3: { n: 1, correct: 0 } } }, [], {}).get("u");
    expect(info).toMatchObject({ rounds: 1, progressed: 6, remaining: 12, total: 18 });
  });

  it("진행 중 회독의 정답은 (rounds+1) 번째 풀이 집계: 2회독 6문항 중 4개 정답, 하위 단원도 합친다", () => {
    const tree = [node("p", [node("a", [], 1), node("b", [], 1)])];
    const m = unitRoundInfo(
      tree,
      { a: { 1: { n: 6, correct: 0 }, 2: { n: 4, correct: 0 } }, b: { 1: { n: 6, correct: 0 }, 2: { n: 2, correct: 0 } } },
      [],
      { a: { 1: { n: 10, correct: 7 }, 2: { n: 4, correct: 3 } }, b: { 1: { n: 8, correct: 8 }, 2: { n: 2, correct: 1 } } },
    );
    expect(m.get("p")).toMatchObject({ rounds: 1, progressed: 6, remaining: 12, nextScore: { correct: 4, n: 6 } });
    expect(m.get("a")).toMatchObject({ nextScore: { correct: 3, n: 4 } });
  });

  it("진행 중 회독을 아직 안 풀었으면 정답 집계는 0/0", () => {
    const info = unitRoundInfo([node("u")], { u: { 0: { n: 1, correct: 0 }, 1: { n: 17, correct: 0 } } }, [], { u: { 1: { n: 17, correct: 15 } } }).get("u");
    // 0회독: 진행 중인 1회독의 정답 = 1번째 풀이 집계 15/17
    expect(info?.nextScore).toEqual({ correct: 15, n: 17 });
    const done = unitRoundInfo([node("u")], { u: { 1: { n: 4, correct: 0 } } }, [], { u: { 1: { n: 4, correct: 4 } } }).get("u");
    expect(done?.nextScore).toEqual({ correct: 0, n: 0 });
  });

  it("모든 문항이 같은 횟수면 다음 회독 진행은 0", () => {
    expect(unitRoundInfo([node("u")], { u: { 2: { n: 4, correct: 0 } } }, [], {}).get("u")).toMatchObject({ rounds: 2, progressed: 0, remaining: 4 });
  });

  it("기록이 하나도 없는 단원(모두 0회)은 진행 0 — 화면에 아무것도 없다", () => {
    expect(unitRoundInfo([node("u")], { u: { 0: { n: 5, correct: 0 } } }, [], {}).get("u")).toMatchObject({ rounds: 0, progressed: 0, remaining: 5, partial: null });
  });

  it("열린 세션 진행이 기록보다 커도 기록을 따른다 (세션에만 있는 답 = 빠진 문항이 남아 보이게)", () => {
    const counts = { u: { 0: { n: 1, correct: 0 }, 1: { n: 3, correct: 0 } } };
    const info = unitRoundInfo([node("u")], counts, [{ sessionId: "s1", unitId: "u", covered: 4, answered: 4 }], {}).get("u");
    expect(info).toMatchObject({ rounds: 0, progressed: 3, remaining: 1, partial: null });
  });

  it("단원 일부만 담은 열린 세션은 partial 로 (가장 많이 푼 것)", () => {
    const part = unitRoundInfo(
      [node("u")],
      { u: { 1: { n: 4, correct: 0 } } },
      [
        { sessionId: "s2", unitId: "u", covered: 2, answered: 1 },
        { sessionId: "s3", unitId: "u", covered: 3, answered: 2 },
      ],
      {},
    ).get("u");
    expect(part).toMatchObject({ progressed: 0, partial: { answered: 2, covered: 3 } });
  });

  it("상위 단원은 하위 단원의 풀이 기록을 합친다", () => {
    const tree = [node("p", [node("a", [], 1), node("b", [], 1)])];
    const m = unitRoundInfo(
      tree,
      { a: { 2: { n: 2, correct: 0 } }, b: { 1: { n: 2, correct: 0 }, 2: { n: 1, correct: 0 } } },
      [],
      { a: { 1: { n: 2, correct: 1 } }, b: { 1: { n: 3, correct: 3 } } },
    );
    expect(m.get("p")).toEqual({ rounds: 1, progressed: 3, remaining: 2, total: 5, perRound: [{ round: 1, correct: 4, n: 5 }], nextScore: { correct: 0, n: 0 }, partial: null });
    expect(m.get("a")).toMatchObject({ rounds: 2, total: 2, progressed: 0 });
  });
});
