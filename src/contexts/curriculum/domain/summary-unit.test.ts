import { describe, expect, it } from "vitest";
import type { KeywordSummary } from "./lesson";
import type { SummaryUnitRef } from "./summary";
import {
  countSummaryBody, splitUnitRowPaths, summaryMapPath, summaryMapStops, summaryNeighbors, summaryUnitParam, summaryUnitPath, unitSummaryCounts, unitsWithSummary,
  type SummaryCountRow, type SummaryIndexRow,
} from "./summary-unit";

// 지어낸 단원 트리: 1강(가상 단원) 아래 2강, 그리고 3강·4강·5강
const UNITS: SummaryUnitRef[] = [
  { id: "u3", parentId: null, no: 3, title: "가상 단원 셋", sort: 3 },
  { id: "u1", parentId: null, no: 1, title: "가상 단원 하나", sort: 1 },
  { id: "u2", parentId: "u1", no: 2, title: "가상 단원 둘", sort: 1 },
  { id: "u4", parentId: null, no: 4, title: "Mock Unit", sort: 4 },
  { id: "u5", parentId: null, no: 5, title: "가상 단원 다섯", sort: 5 },
];
const none = new Set<string>();
const has = (ids: string[], draft: string[] = []) => new Map(ids.map((i) => [i, { draft: draft.includes(i) }]));
const stops = (withSummary: string[], hidden: ReadonlySet<string> = none, draft: string[] = []) => summaryMapStops({ units: UNITS, hidden, withSummary: has(withSummary, draft) });

describe("summaryMapStops: 목차 지도 칸", () => {
  it("숨기지 않은 단원 전부를 트리 순서로, 요약 없는 단원은 enabled false, 라벨은 unitLabel, 경로는 위 단원부터", () => {
    const s = stops(["u3", "u2"]);
    expect(s.map((x) => [x.id, x.label, x.enabled])).toEqual([
      ["u1", "1강 - 가상 단원 하나", false],
      ["u2", "2강 - 가상 단원 둘", true],
      ["u3", "3강 - 가상 단원 셋", true],
      ["u4", "4. Mock Unit", false],
      ["u5", "5강 - 가상 단원 다섯", false],
    ]);
    expect(s[1].path).toEqual(["1강 - 가상 단원 하나", "2강 - 가상 단원 둘"]);
  });
  it("숨긴 단원(호출한 쪽이 하위까지 펼친 것)은 빠진다", () => {
    expect(stops(["u2", "u3"], new Set(["u1", "u2"])).map((x) => x.id)).toEqual(["u3", "u4", "u5"]);
  });
  it("초안뿐인 단원은 draft, 요약 없는 단원은 draft 가 아니다", () => {
    expect(stops(["u2", "u3"], none, ["u3"]).map((x) => [x.id, x.draft])).toEqual([["u1", false], ["u2", false], ["u3", true], ["u4", false], ["u5", false]]);
  });
});

describe("unitsWithSummary: 요약 있는 단원과 초안 여부", () => {
  const idx = (unitId: string | null, status: "published" | "draft" = "published", trackId: string | null = null): SummaryIndexRow => ({ unitId, trackId, status });
  it("고른 트랙의 단원 행과 과목 단위 문서 칸의 단원을 모은다 (과목 단위 행·다른 트랙은 빼고)", () => {
    const m = unitsWithSummary([idx(null), idx("u1"), idx("u2", "published", "t1")], null, { sections: [{ unitId: "u3" }, { unitId: null }], draft: false });
    expect([...m.keys()].sort()).toEqual(["u1", "u3"]);
  });
  it("게시본이 하나라도 있으면 초안이 아니다", () => {
    const m = unitsWithSummary([idx("u1", "draft"), idx("u2", "draft")], null, { sections: [{ unitId: "u2" }], draft: false });
    expect(m.get("u1")).toEqual({ draft: true });
    expect(m.get("u2")).toEqual({ draft: false });
  });
  it("과목 단위 문서가 초안이면 그 칸의 단원도 초안", () => {
    expect(unitsWithSummary([], null, { sections: [{ unitId: "u3" }], draft: true }).get("u3")).toEqual({ draft: true });
  });
  it("칸 묶음을 여럿 받는다 (단원 행의 경로 칸은 행마다 초안 여부가 다르다)", () => {
    const m = unitsWithSummary([], null, { sections: [{ unitId: "u3" }], draft: true }, { sections: [{ unitId: "u3" }, { unitId: "u4" }], draft: false }, { sections: [{ unitId: "u5" }], draft: true });
    expect(Object.fromEntries(m)).toEqual({ u3: { draft: false }, u4: { draft: false }, u5: { draft: true } });
  });
});

describe("splitUnitRowPaths: 단원 행의 경로 칸 떼어 내기", () => {
  const row = (unitId: string | null, body: Record<string, unknown>): KeywordSummary => ({
    id: "y", subjectId: "s", unitId, trackId: null, body, status: "published", updatedAt: "2026-12-26T00:00:00Z",
  });
  it("경로 있는 칸만 routed(과목 단위 모양, 결론·마무리·맨 위 keywords 없음)로, 나머지는 own 에 남긴다", () => {
    const pathless = { unit_path: " > ", keywords: [{ term: "제 칸" }] };
    const elsewhere = { unit_path: ["가상 단원 셋"], keywords: [{ term: "남의 칸" }] };
    const r = row("u1", { conclusion: "결론", wrap_up: "마무리", keywords: [{ term: "맨 위" }], units: [pathless, elsewhere, "모르는 값"] });
    const { own, routed } = splitUnitRowPaths(r);
    expect(own.body).toEqual({ conclusion: "결론", wrap_up: "마무리", keywords: [{ term: "맨 위" }], units: [pathless, "모르는 값"] });
    expect(own.unitId).toBe("u1");
    expect(routed).toMatchObject({ unitId: null, status: "published", body: { units: [elsewhere] } });
    expect(Object.keys(routed!.body)).toEqual(["units"]);
  });
  it("경로 칸이 없거나 과목 단위 행이면 그대로 (routed null)", () => {
    const plain = row("u1", { keywords: [{ term: "가" }], units: [{ keywords: [{ term: "나" }] }] });
    expect(splitUnitRowPaths(plain)).toEqual({ own: plain, routed: null });
    const subject = row(null, { units: [{ unit_path: "가상 단원 셋", keywords: [] }] });
    expect(splitUnitRowPaths(subject)).toEqual({ own: subject, routed: null });
    expect(splitUnitRowPaths(row("u1", { units: "배열 아님" })).routed).toBeNull();
  });
});

describe("summaryNeighbors: 강 화면의 이전·다음 강", () => {
  it("요약 있는 단원끼리 잇는다 (요약 없는 단원은 건너뛴다)", () => {
    const n = summaryNeighbors(stops(["u2", "u3", "u5"]), "u3");
    expect([n?.at.id, n?.prev?.id, n?.next?.id]).toEqual(["u3", "u2", "u5"]);
  });
  it("첫 강은 이전이, 마지막 강은 다음이 없다", () => {
    const s = stops(["u2", "u3", "u5"]);
    expect(summaryNeighbors(s, "u2")?.prev).toBeNull();
    expect(summaryNeighbors(s, "u5")?.next).toBeNull();
  });
  it("요약 없는 단원·숨긴 단원·모르는 단원은 null (화면은 404)", () => {
    expect(summaryNeighbors(stops(["u2", "u3"]), "u4")).toBeNull();
    expect(summaryNeighbors(stops(["u2", "u3"], new Set(["u3"])), "u3")).toBeNull();
    expect(summaryNeighbors(stops(["u2", "u3"]), "nope")).toBeNull();
  });
  it("숨긴 단원은 다음 강에서도 건너뛴다", () => {
    expect(summaryNeighbors(stops(["u2", "u3", "u5"], new Set(["u3"])), "u2")?.next?.id).toBe("u5");
  });
});

describe("주소", () => {
  const U = "AAAAAAAA-0000-4000-8000-00000000000A";
  it("목차와 강 화면 주소 (레슨 화면과 같은 모양)", () => {
    expect(summaryMapPath("s1")).toBe("/learn/summary/s1");
    expect(summaryUnitPath("s1", "u2")).toBe("/learn/summary/s1/unit/u2");
  });
  it("summaryUnitParam: uuid 모양만 소문자로, 배열이면 첫 값, 아니면 null", () => {
    expect(summaryUnitParam(U)).toBe(U.toLowerCase());
    expect(summaryUnitParam([U, "x"])).toBe(U.toLowerCase());
    expect(summaryUnitParam("x),unit_id.not.is.null")).toBeNull();
    expect(summaryUnitParam(undefined)).toBeNull();
    expect(summaryUnitParam("")).toBeNull();
  });
});

describe("countSummaryBody: 요약 행 하나가 자기 단원에 붙이는 키워드·★ 수 (DB 함수 summary_unit_counts 와 같은 규칙)", () => {
  it("맨 위 keywords + 경로 없는 units 칸만. ★ = star true 또는 level 2. term 없는 것·객체 아닌 것은 세지 않는다", () => {
    const body = {
      keywords: [
        { term: "가상 키워드 1", star: true },
        { term: "가상 키워드 2", star: false },
        { term: "가상 키워드 3", level: 2 },
        { term: "가상 키워드 4", level: 1 },
        { term: "   ", star: true },
        { desc: "term 없음", star: true },
        "글자만",
        null,
      ],
      units: [
        { keywords: [{ term: "경로 없는 칸", star: true }] },
        { unit_path: "", keywords: [{ term: "빈 문자열 경로" }] },
        { unit_path: " > ", keywords: [{ term: "구분자만 있는 경로" }] },
        { unit_path: [], keywords: [{ term: "빈 배열 경로", star: true }] },
        { unit_path: "가상 단원 다른 곳", keywords: [{ term: "다른 단원 칸", star: true }] },
        { unit_path: ["가상 단원"], keywords: [{ term: "배열 경로 칸" }] },
        { unit_path: null, keywords: "배열 아님" },
        "칸 아님",
      ],
    };
    expect(countSummaryBody(body)).toEqual({ keywords: 8, starred: 4 });
  });

  it("모르는 모양은 0", () => {
    expect(countSummaryBody(null)).toEqual({ keywords: 0, starred: 0 });
    expect(countSummaryBody({ keywords: "x", units: {} })).toEqual({ keywords: 0, starred: 0 });
    expect(countSummaryBody([{ term: "배열 본문" }])).toEqual({ keywords: 0, starred: 0 });
  });
});

describe("unitSummaryCounts: 단원별 키워드·★ 수", () => {
  const r = (unitId: string | null, keywords: number, starred: number, trackId: string | null = null): SummaryCountRow => ({ unitId, trackId, status: "published", keywords, starred });

  it("고른 트랙의 단원 행 수 + 과목 단위 행에서 그 단원에 붙은 칸. 과목 행 자체·다른 트랙·요약 없는 단원은 없다", () => {
    const counts = unitSummaryCounts(
      [r(null, 9, 9), r("u1", 3, 1), r("u2", 5, 0), r("u3", 7, 7, "t1")],
      null,
      [
        { unitId: "u2", keywords: [{ term: "a", desc: "", star: true, source: null }, { term: "b", desc: "", star: false, source: null }] },
        { unitId: "u4", keywords: [{ term: "c", desc: "", star: true, source: null }] },
        { unitId: null, keywords: [{ term: "못 찾은 칸", desc: "", star: true, source: null }] },
      ],
    );
    expect(Object.fromEntries(counts)).toEqual({ u1: { keywords: 3, starred: 1 }, u2: { keywords: 7, starred: 1 }, u4: { keywords: 1, starred: 1 } });
  });
});
