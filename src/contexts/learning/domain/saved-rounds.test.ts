import { describe, expect, it } from "vitest";
import { groupByExamRound, roundNumber, sortRoundSets } from "./saved-rounds";

const sets = [
  { id: "s10", title: "모의고사 10회", createdAt: "2026-01-01" },
  { id: "s2", title: "모의고사 2회", createdAt: "2026-03-01" },
  { id: "sx", title: "기출 B", createdAt: "2026-02-02" },
  { id: "sy", title: "기출 A", createdAt: "2026-02-01" },
];
type Q = { id: string; set: string | null; ord: number };
const g = (qs: Q[]) => groupByExamRound(qs, (q) => q.set, (q) => q.ord, sets, "회차 미지정");

describe("saved-rounds", () => {
  it("제목에서 회차 번호를 뽑는다", () => {
    expect(roundNumber("모의고사 12회")).toBe(12);
    expect(roundNumber("기출 A")).toBeNull();
  });
  it("번호 순 → 번호 없는 것은 createdAt 순", () => {
    expect(sortRoundSets(sets).map((s) => s.id)).toEqual(["s2", "s10", "sy", "sx"]);
  });
  it("회차 번호 순으로 묶고 세트 없는 문항은 맨 뒤", () => {
    const r = g([
      { id: "a", set: null, ord: 1 },
      { id: "b", set: "s10", ord: 1 },
      { id: "c", set: "s2", ord: 1 },
      { id: "d", set: "gone", ord: 2 },
    ]);
    expect(r.map((x) => x.label)).toEqual(["모의고사 2회", "모의고사 10회", "회차 미지정"]);
    expect(r[2].items.map((x) => x.id)).toEqual(["a", "d"]);
  });
  it("같은 세트 안은 ord 순, 빈 회차는 만들지 않는다", () => {
    const r = g([
      { id: "a", set: "s2", ord: 5 },
      { id: "b", set: "s2", ord: 2 },
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].items.map((x) => x.id)).toEqual(["b", "a"]);
  });
});
