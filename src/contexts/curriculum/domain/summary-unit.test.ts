import { describe, expect, it } from "vitest";
import type { SummaryUnitRef, SummaryView } from "./summary";
import { chooseSummaryUnit, summaryUnitPath, viewOfChoice } from "./summary-unit";

// 지어낸 단원 트리: 1강(가상 단원) 아래 2강, 그리고 3강·4강·5강
const UNITS: SummaryUnitRef[] = [
  { id: "u3", parentId: null, no: 3, title: "가상 단원 셋", sort: 3 },
  { id: "u1", parentId: null, no: 1, title: "가상 단원 하나", sort: 1 },
  { id: "u2", parentId: "u1", no: 2, title: "가상 단원 둘", sort: 1 },
  { id: "u4", parentId: null, no: 4, title: "Mock Unit", sort: 4 },
  { id: "u5", parentId: null, no: 5, title: "가상 단원 다섯", sort: 5 },
];
const none = new Set<string>();
const choose = (withSummary: string[], requested: string | null = null, hidden: ReadonlySet<string> = none) =>
  chooseSummaryUnit({ units: UNITS, hidden, withSummary: new Set(withSummary), requested });

describe("chooseSummaryUnit: 1강씩 보기의 단원 고르기", () => {
  it("요청이 없으면 트리 순서로 요약 있는 첫 단원, 과목 단위 내용도 함께", () => {
    const c = choose(["u3", "u2"]);
    expect(c.selected).toBe("u2");
    expect(c.subjectLevel).toBe(true);
    expect(c.prev).toBeNull();
    expect(c.next?.id).toBe("u3");
  });
  it("고르기 줄은 숨기지 않은 단원 전부를 트리 순서로, 요약 없는 단원은 enabled false, 라벨은 unitLabel", () => {
    const c = choose(["u3", "u2"]);
    expect(c.items.map((i) => [i.id, i.label, i.enabled])).toEqual([
      ["u1", "1강 - 가상 단원 하나", false],
      ["u2", "2강 - 가상 단원 둘", true],
      ["u3", "3강 - 가상 단원 셋", true],
      ["u4", "4. Mock Unit", false],
      ["u5", "5강 - 가상 단원 다섯", false],
    ]);
  });
  it("요청한 단원을 고르고, 이전·다음은 요약 있는 단원끼리 잇는다", () => {
    const c = choose(["u2", "u3", "u5"], "u3");
    expect(c.selected).toBe("u3");
    expect(c.subjectLevel).toBe(false);
    expect(c.prev?.id).toBe("u2");
    expect(c.next?.id).toBe("u5");
  });
  it("첫 단원을 직접 요청해도 기본 화면과 같다", () => {
    expect(choose(["u2", "u3"], "u2")).toEqual(choose(["u2", "u3"]));
  });
  it("마지막 단원은 다음이 없다", () => {
    const c = choose(["u2", "u3", "u5"], "u5");
    expect(c.next).toBeNull();
    expect(c.prev?.id).toBe("u3");
  });
  it("모르는 id·요약 없는 단원 요청은 기본 단원으로 돌아간다", () => {
    expect(choose(["u2", "u3"], "nope").selected).toBe("u2");
    expect(choose(["u2", "u3"], "u4").selected).toBe("u2");
    expect(choose(["u2", "u3"], "u4").subjectLevel).toBe(true);
  });
  it("숨긴 단원은 줄에서 빠지고, 그 단원을 요청하면 기본 단원으로", () => {
    const c = choose(["u2", "u3", "u5"], "u2", new Set(["u1", "u2"]));
    expect(c.items.map((i) => i.id)).toEqual(["u3", "u4", "u5"]);
    expect(c.selected).toBe("u3");
    expect(c.subjectLevel).toBe(true);
  });
  it("요약 있는 단원이 하나 이하면 고르기 줄 없이 예전처럼 한 화면", () => {
    const one = choose(["u4"], "u3");
    expect(one.items).toEqual([]);
    expect(one.selected).toBe("u4");
    expect(one.subjectLevel).toBe(true);
    expect([one.prev, one.next]).toEqual([null, null]);
    const zero = choose([]);
    expect(zero).toEqual({ items: [], selected: null, subjectLevel: true, prev: null, next: null });
  });
  it("숨겨서 요약 있는 단원이 하나만 남아도 고르기 줄을 감춘다", () => {
    expect(choose(["u2", "u3"], null, new Set(["u3"])).items).toEqual([]);
  });
});

describe("viewOfChoice: 고른 단원만 남긴다", () => {
  const sec = (unitId: string | null, anchor: string) => ({ anchor, unitId, path: [anchor], keywords: [], wrapUp: "x" });
  const view: SummaryView = { conclusion: "가짜 결론", wrapUp: "가짜 마무리", hasDraft: true, sections: [sec("u2", "a"), sec("u3", "b"), sec(null, "c")] };
  it("기본 화면은 결론·마무리·단원 못 찾은 칸과 고른 단원", () => {
    const v = viewOfChoice(view, { selected: "u2", subjectLevel: true });
    expect([v.conclusion, v.wrapUp, v.hasDraft]).toEqual(["가짜 결론", "가짜 마무리", true]);
    expect(v.sections.map((s) => s.anchor)).toEqual(["a", "c"]);
  });
  it("다른 단원 화면은 그 단원 칸만", () => {
    const v = viewOfChoice(view, { selected: "u3", subjectLevel: false });
    expect([v.conclusion, v.wrapUp]).toEqual([null, null]);
    expect(v.sections.map((s) => s.anchor)).toEqual(["b"]);
  });
});

describe("summaryUnitPath", () => {
  it("단원이 없으면 기본 화면 주소", () => {
    expect(summaryUnitPath("s1")).toBe("/learn/summary/s1");
    expect(summaryUnitPath("s1", "u2")).toBe("/learn/summary/s1?unit=u2");
  });
});
