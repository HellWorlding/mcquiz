import { describe, expect, it } from "vitest";
import { answerCells, capIds, circled, circledList, parseUnitIds, parseWorksheetMode, unitHeadingFlags, unitRank, WORKSHEET_LIMIT } from "./worksheet";

describe("문제지 순수 규칙", () => {
  it("모드는 알려진 값만, 아니면 문제만", () => {
    expect(parseWorksheetMode("answers")).toBe("answers");
    expect(parseWorksheetMode("explanations")).toBe("explanations");
    expect(parseWorksheetMode("x")).toBe("questions");
    expect(parseWorksheetMode(undefined)).toBe("questions");
  });
  it("단원 id 는 쉼표로 나누고 빈 값·중복을 뺀다", () => {
    expect(parseUnitIds("a, b,,a")).toEqual(["a", "b"]);
    expect(parseUnitIds(undefined)).toEqual([]);
  });
  it("반복된 쿼리 값: units 는 합치고 mode 는 첫 값", () => {
    expect(parseUnitIds(["a,b", "b", "c"])).toEqual(["a", "b", "c"]);
    expect(parseWorksheetMode(["answers", "explanations"])).toBe("answers");
    expect(parseWorksheetMode([])).toBe("questions");
  });
  it("단원 id 는 개수를 자르지 않는다", () => {
    const ids = Array.from({ length: 250 }, (_, i) => `u${i}`);
    expect(parseUnitIds(ids.join(","))).toHaveLength(250);
  });
  it("상한: 300개까지, 넘으면 truncated 와 원래 개수", () => {
    const ids = Array.from({ length: 305 }, (_, i) => `q${i}`);
    const r = capIds(ids);
    expect(r.ids).toHaveLength(WORKSHEET_LIMIT);
    expect(r).toMatchObject({ total: 305, truncated: true });
    expect(capIds(ids.slice(0, 300))).toMatchObject({ total: 300, truncated: false });
  });
  it("정답표 칸: 번호-동그라미 숫자, 정답이 없으면 —", () => {
    expect(circled(3)).toBe("③");
    expect(circled(12)).toBe("12");
    expect(answerCells([[3], [1], [], [5]])).toEqual(["1-③", "2-①", "3-—", "4-⑤"]);
  });
  it("복수 정답 칸은 정답 번호를 오름차순으로 잇는다, ⑩ 까지 동그라미", () => {
    expect(circled(10)).toBe("⑩");
    expect(circled(11)).toBe("11");
    expect(circledList([3, 1, 3])).toBe("①③");
    expect(circledList([])).toBe("");
    expect(answerCells([[3, 1], [10, 2, 6]])).toEqual(["1-①③", "2-②⑥⑩"]);
  });
  it("단원 제목은 바뀔 때만, 단원 없는 문항은 제목 없음", () => {
    expect(unitHeadingFlags(["u1", "u1", "u2", null, "u2"])).toEqual([true, false, true, false, true]);
  });
  it("트리 순서 번호: 모르는 단원, 단원 없음은 뒤", () => {
    const r = unitRank(["a", "b"]);
    expect(r("a")).toBeLessThan(r("b"));
    expect(r("b")).toBeLessThan(r("zzz"));
    expect(r("zzz")).toBeLessThan(r(null));
  });
});
