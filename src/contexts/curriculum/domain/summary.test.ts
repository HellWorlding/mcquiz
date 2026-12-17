import { describe, expect, it } from "vitest";
import type { KeywordSummary, Track } from "./lesson";
import { assembleSummaryView, orderUnits, pickSummaryTrack, readSummaryBody, readUnitPath, starredOnly, type SummaryUnitRef } from "./summary";

const unit = (id: string, title: string, parentId: string | null = null, sort = 0, no: number | null = null): SummaryUnitRef => ({ id, parentId, no, title, sort });
const row = (body: unknown, over: Partial<KeywordSummary> = {}): KeywordSummary => ({
  id: Math.random().toString(36).slice(2), subjectId: "s1", unitId: null, trackId: null, body: body as Record<string, unknown>, status: "published", updatedAt: "2026-12-13T00:00:00Z", ...over,
});
const track = (id: string, sort: number): Track => ({ id, subjectId: "s1", name: id, level: 1, sort });

// 지어낸 과목: 달 기지 생활
const units = [unit("u2", "식량", null, 2), unit("u1", "공기", null, 1), unit("u1a", "산소 탱크", "u1", 1)];

describe("readSummaryBody", () => {
  it("아는 모양만 꺼내고 모르는 값은 버린다", () => {
    const b = readSummaryBody({
      conclusion: "  숨이 먼저다 ",
      units: [
        { unit_path: "공기 > 산소 탱크", keywords: [{ term: "압력", desc: "탱크 안의 힘", star: true, source: "원문 한 줄" }, { desc: "이름 없음" }, 3, null], wrap_up: "밸브를 잠근다" },
        "엉뚱한 값",
      ],
      extra: { anything: 1 },
    });
    expect(b.conclusion).toBe("숨이 먼저다");
    expect(b.parts).toHaveLength(1);
    expect(b.parts[0]).toEqual({ path: ["공기", "산소 탱크"], keywords: [{ term: "압력", desc: "탱크 안의 힘", star: true, source: "원문 한 줄" }], wrapUp: "밸브를 잠근다" });
  });
  it("body 가 객체가 아니어도 빈 결과", () => {
    for (const v of [null, "글", 1, [], undefined]) expect(readSummaryBody(v)).toEqual({ conclusion: null, wrapUp: null, keywords: [], parts: [] });
  });
  it("star 는 true 일 때만, desc·source 가 없으면 빈 값", () => {
    expect(readSummaryBody({ keywords: [{ term: "물", star: "yes" }] }).keywords).toEqual([{ term: "물", desc: "", star: false, source: null }]);
  });
  it("단원 경로는 배열 또는 > · › 로 나눈 문자열", () => {
    expect(readUnitPath(["가", " 나 ", 1])).toEqual(["가", "나"]);
    expect(readUnitPath("가 › 나")).toEqual(["가", "나"]);
    expect(readUnitPath(7)).toEqual([]);
  });
});

describe("orderUnits", () => {
  it("부모 → 자식, sort 순서로 경로를 만든다", () => {
    expect(orderUnits(units).map((u) => u.path)).toEqual([["공기"], ["공기", "산소 탱크"], ["식량"]]);
  });
});

describe("pickSummaryTrack", () => {
  it("기본 트랙 행이 있으면 기본, 없으면 순서상 첫 트랙", () => {
    expect(pickSummaryTrack([{ trackId: "t2" }, { trackId: null }], [])).toBeNull();
    expect(pickSummaryTrack([{ trackId: "t2" }, { trackId: "t1" }], [track("t1", 2), track("t2", 1)])).toBe("t2");
    expect(pickSummaryTrack([{ trackId: "tx" }], [])).toBe("tx");
  });
});

describe("assembleSummaryView", () => {
  it("결론 행의 units 를 단원 트리 순서로 붙이고, 못 찾은 경로는 뒤에 둔다", () => {
    const v = assembleSummaryView(
      [
        row({
          conclusion: "숨이 먼저다",
          wrap_up: "오늘도 무사히",
          units: [
            { unit_path: ["식량"], keywords: [{ term: "감자", desc: "기지에서 키운다" }] },
            { unit_path: ["없는 단원"], keywords: [{ term: "유령", desc: "?" }] },
            { unit_path: "공기", keywords: [{ term: "환기", desc: "하루 두 번", star: true }] },
          ],
        }),
      ],
      units,
    );
    expect(v.conclusion).toBe("숨이 먼저다");
    expect(v.wrapUp).toBe("오늘도 무사히");
    expect(v.sections.map((s) => [s.anchor, s.path.join(">")])).toEqual([
      ["unit-u1", "공기"],
      ["unit-u2", "식량"],
      ["summary-part-0", "없는 단원"],
    ]);
    expect(v.hasDraft).toBe(false);
  });
  it("단원 행(unit_id)은 그 단원 칸, 같은 단원은 하나로 합친다", () => {
    const v = assembleSummaryView(
      [
        row({ keywords: [{ term: "탱크", desc: "a" }], wrap_up: "끝" }, { unitId: "u1a" }),
        row({ units: [{ unit_path: "공기 > 산소 탱크", keywords: [{ term: "압력", desc: "b" }] }] }),
      ],
      units,
    );
    expect(v.sections).toHaveLength(1);
    expect(v.sections[0]).toMatchObject({ anchor: "unit-u1a", unitId: "u1a", path: ["공기", "산소 탱크"], wrapUp: "끝" });
    expect(v.sections[0].keywords.map((k) => k.term)).toEqual(["탱크", "압력"]);
    expect(v.conclusion).toBeNull();
  });
  it("한 트랙만 그리고, 초안이 섞여 있으면 표시한다", () => {
    const v = assembleSummaryView(
      [row({ conclusion: "트랙 결론" }, { trackId: "t1" }), row({ conclusion: "기본 결론" }, { status: "draft" })],
      units,
      [track("t1", 0)],
    );
    expect(v.conclusion).toBe("기본 결론");
    expect(v.hasDraft).toBe(true);
  });
  it("요약이 없으면 빈 화면", () => {
    expect(assembleSummaryView([], units)).toEqual({ conclusion: null, sections: [], wrapUp: null, hasDraft: false });
  });
});

describe("starredOnly", () => {
  it("★ 키워드만 남기고 빈 단원은 뺀다", () => {
    const v = assembleSummaryView(
      [row({ units: [{ unit_path: "공기", keywords: [{ term: "환기", star: true }, { term: "먼지" }] }, { unit_path: "식량", keywords: [{ term: "감자" }] }] })],
      units,
    );
    const s = starredOnly(v.sections);
    expect(s.map((x) => x.anchor)).toEqual(["unit-u1"]);
    expect(s[0].keywords.map((k) => k.term)).toEqual(["환기"]);
  });
});

describe("starredOnly 와 별 2단계", () => {
  it("★★(level 2)도 ★ 만 보기에 남는다", () => {
    const kw = (term: string, star: boolean, level?: 2) => ({ term, desc: "", star, source: null, ...(level ? { level } : {}) });
    const sections = [{ anchor: "a", unitId: null, path: ["가"], keywords: [kw("x", false), kw("y", true), kw("z", true, 2)], wrapUp: null }];
    expect(starredOnly(sections)[0].keywords.map((k) => k.term)).toEqual(["y", "z"]);
  });
});
