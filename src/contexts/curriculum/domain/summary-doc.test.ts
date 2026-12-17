import { describe, expect, it } from "vitest";
import { assembleSummaryView, readSummaryBody, type SummaryUnitRef } from "./summary";
import { parseSummaryDoc, parseSummaryJson, parseSummaryMd, summaryBodyOf, toSummaryJson, toSummaryMd } from "./summary-doc";

const SUBJECT = "11111111-2222-4333-8444-555555555555";
const DOC = `---
format: mcquiz-summary v1
subject_id: ${SUBJECT}
track: 초급
---
# 결론
전체 결론 첫 줄
둘째 줄

## 1장 > 가 절
- ★ 핵심어 — 짧은 정의
  > 원문: 본문에서 따온 문장
  > 이어지는 줄
- 보조어 - 하이픈 구분
- 설명 없는 말
### 마무리
한 줄 마무리

## 1장 > 나 절
- ★ 다른 말 – 엔대시

# 마무리
전체 마무리
`;

describe("parseSummaryMd", () => {
  const r = parseSummaryMd(DOC);
  it("결론·단원·키워드·원문·마무리를 읽는다", () => {
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({ subjectId: SUBJECT, track: "초급", status: "published", conclusion: "전체 결론 첫 줄\n둘째 줄", wrapUp: "전체 마무리" });
    expect(r.data.units).toHaveLength(2);
    expect(r.data.units[0]).toMatchObject({ unitPath: ["1장", "가 절"], wrapUp: "한 줄 마무리" });
    expect(r.data.units[0].keywords).toEqual([
      { term: "핵심어", desc: "짧은 정의", star: true, source: "본문에서 따온 문장\n이어지는 줄" },
      { term: "보조어", desc: "하이픈 구분", star: false, source: null },
      { term: "설명 없는 말", desc: "", star: false, source: null },
    ]);
    expect(r.data.units[1].keywords[0]).toMatchObject({ term: "다른 말", desc: "엔대시", star: true });
  });
  it("같은 단원이 두 번이면 실패", () => {
    expect(parseSummaryMd("## 가\n- a — b\n## 가\n- c — d").ok).toBe(false);
  });
  it("원문이 키워드 앞에 나오면 실패", () => {
    expect(parseSummaryMd("## 가\n> 원문: x").ok).toBe(false);
  });
  it("내용이 없으면 실패, 키워드 없는 단원은 경고하고 건너뛴다", () => {
    expect(parseSummaryMd("---\ntrack: a\n---\n").ok).toBe(false);
    const w = parseSummaryMd("# 결론\n끝\n## 가");
    expect(w.ok && w.data.units).toEqual([]);
    expect(w.ok && w.data.warnings.length).toBeGreaterThan(0);
  });
});

describe("parseSummaryJson", () => {
  it("PRD JSON 모양을 읽는다", () => {
    const r = parseSummaryJson({ conclusion: "c", units: [{ unit_path: ["1장", "가 절"], keywords: [{ term: "t", desc: "d", star: true, source: "s" }], wrap_up: "w" }] });
    expect(r).toMatchObject({ ok: true, data: { conclusion: "c", units: [{ unitPath: ["1장", "가 절"], wrapUp: "w", keywords: [{ term: "t", star: true, source: "s" }] }] } });
  });
  it("단원 경로 문자열(a > b)도 받는다", () => {
    const r = parseSummaryJson({ units: [{ unit_path: "1장 > 가 절", keywords: [{ term: "t" }] }] });
    expect(r).toMatchObject({ ok: true, data: { units: [{ unitPath: ["1장", "가 절"] }] } });
  });
  it("모양이 틀리면 조용히 버리지 않고 실패한다", () => {
    expect(parseSummaryJson({ units: [{ unit_path: "가", keywords: [{ desc: "d" }] }] }).ok).toBe(false);
    expect(parseSummaryJson({ units: [{ keywords: [] }] }).ok).toBe(false);
    expect(parseSummaryJson({ units: "x" }).ok).toBe(false);
    expect(parseSummaryJson({ conclusion: 3 }).ok).toBe(false);
    expect(parseSummaryJson({ units: [{ unit_path: "가", keywords: [{ term: "t", star: "y" }] }] }).ok).toBe(false);
    expect(parseSummaryJson({ format: "mcquiz-summary v9", conclusion: "c" }).ok).toBe(false);
  });
});

describe("parseSummaryDoc", () => {
  it("{ 로 시작하면 JSON, 아니면 MD, 깨진 JSON 은 실패, 200KB 초과는 실패", () => {
    expect(parseSummaryDoc('{"conclusion":"c"}').ok).toBe(true);
    expect(parseSummaryDoc("# 결론\n글").ok).toBe(true);
    expect(parseSummaryDoc("{깨짐").ok).toBe(false);
    expect(parseSummaryDoc(`# 결론\n${"가".repeat(70_000)}`).ok).toBe(false);
  });
});

describe("저장 모양은 요약 화면이 읽는 모양과 같다", () => {
  const doc = parseSummaryMd(DOC);
  if (!doc.ok) throw new Error(doc.error);
  const units: SummaryUnitRef[] = [
    { id: "a", parentId: null, no: 1, title: "1장", sort: 1 },
    { id: "b", parentId: "a", no: null, title: "가 절", sort: 1 },
    { id: "c", parentId: "a", no: null, title: "나 절", sort: 2 },
  ];
  const body = summaryBodyOf(doc.data, [["1장", "가 절"], ["1장", "나 절"]]);
  it("readSummaryBody 가 그대로 읽는다", () => {
    const b = readSummaryBody(body);
    expect(b.conclusion).toBe("전체 결론 첫 줄\n둘째 줄");
    expect(b.wrapUp).toBe("전체 마무리");
    expect(b.parts.map((p) => p.path)).toEqual([["1장", "가 절"], ["1장", "나 절"]]);
    expect(b.parts[0].keywords[0]).toMatchObject({ term: "핵심어", star: true });
  });
  it("assembleSummaryView 가 단원 칸에 붙인다", () => {
    const view = assembleSummaryView([{ id: "r", subjectId: SUBJECT, unitId: null, trackId: null, body, status: "published", updatedAt: "" }], units);
    expect(view.sections.map((s) => s.unitId)).toEqual(["b", "c"]);
    expect(view.sections[0].keywords).toHaveLength(3);
    expect(view.conclusion).toContain("전체 결론");
  });
  it("내보내기(MD·JSON)를 다시 읽으면 같은 문서", () => {
    const view = assembleSummaryView([{ id: "r", subjectId: SUBJECT, unitId: null, trackId: null, body, status: "published", updatedAt: "" }], units);
    const input = { subjectId: SUBJECT, track: "초급", status: "published" as const, conclusion: view.conclusion, wrapUp: view.wrapUp, sections: view.sections };
    for (const text of [toSummaryMd(input), JSON.stringify(toSummaryJson(input))]) {
      const again = parseSummaryDoc(text);
      expect(again.ok).toBe(true);
      if (!again.ok) continue;
      expect(again.data.conclusion).toBe(doc.data.conclusion);
      expect(again.data.wrapUp).toBe(doc.data.wrapUp);
      expect(again.data.units.map((u) => u.keywords)).toEqual(doc.data.units.map((u) => u.keywords));
      expect(again.data.units.map((u) => u.wrapUp)).toEqual(doc.data.units.map((u) => u.wrapUp));
    }
  });
});

describe("자유 글 안의 제목 모양 줄", () => {
  it("결론·마무리 안의 # 줄은 내보낼 때 이스케이프되어 구조로 읽히지 않고 왕복한다", () => {
    const conclusion = "Intro\n## U\n- K\n\\## 이미 백슬래시\n```\n## 코드 안\n```";
    const input = { subjectId: SUBJECT, track: null, status: "published" as const, conclusion, wrapUp: "# 마무리처럼\n### 마무리", sections: [{ path: ["U"], keywords: [{ term: "T", desc: "d", star: false, source: null }], wrapUp: "## X\n끝" }] };
    const again = parseSummaryMd(toSummaryMd(input));
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.data.conclusion).toBe(conclusion);
    expect(again.data.wrapUp).toBe("# 마무리처럼\n### 마무리");
    expect(again.data.units).toHaveLength(1);
    expect(again.data.units[0].keywords.map((k) => k.term)).toEqual(["T"]);
    expect(again.data.units[0].wrapUp).toBe("## X\n끝");
  });
});

describe("별 2단계(level)와 굵은 키워드", () => {
  const MD = `## 1장 > 가 절
- ★★ 아주 중요 — 설명
- ★ 중요
- **가 — 나** — 줄표가 든 키워드
- ★★ **다 - 라** - 하이픈 구분
- **굵게만**
- 평범

### 마무리
`;
  const parsed = parseSummaryMd(MD);
  if (!parsed.ok) throw new Error(parsed.error);
  const kws = parsed.data.units[0].keywords;
  it("★★ 는 level 2(star 도 true), ★ 는 level 없음, 굵은 부분 전체가 키워드이고 ** 는 뗀다", () => {
    expect(kws).toEqual([
      { term: "아주 중요", desc: "설명", star: true, source: null, level: 2 },
      { term: "중요", desc: "", star: true, source: null },
      { term: "가 — 나", desc: "줄표가 든 키워드", star: false, source: null },
      { term: "다 - 라", desc: "하이픈 구분", star: true, source: null, level: 2 },
      { term: "굵게만", desc: "", star: false, source: null },
      { term: "평범", desc: "", star: false, source: null },
    ]);
  });
  it("빈 '### 마무리' 는 wrapGiven 으로 구분된다", () => {
    expect(parsed.data.units[0]).toMatchObject({ wrapUp: null, wrapGiven: true });
    const none = parseSummaryMd("## 1장\n- 말\n");
    expect(none.ok && none.data.units[0].wrapGiven).toBeUndefined();
  });
  it("JSON level 은 1·2 만, level 2 는 star 도 true", () => {
    const r = parseSummaryJson({ units: [{ unit_path: "가", keywords: [{ term: "t", level: 2 }] }] });
    expect(r).toMatchObject({ ok: true, data: { units: [{ keywords: [{ star: true, level: 2 }] }] } });
    expect(parseSummaryJson({ units: [{ unit_path: "가", keywords: [{ term: "t", level: 3 }] }] }).ok).toBe(false);
  });
  it("MD·JSON 내보내기와 읽기가 왕복한다 (줄표 키워드는 ** 로 감싼다)", () => {
    const sections = [{ path: ["1장", "가 절"], keywords: kws, wrapUp: null }];
    const input = { subjectId: SUBJECT, track: null, status: "published" as const, conclusion: null, wrapUp: null, sections };
    const md = toSummaryMd(input);
    expect(md).toContain("- ★★ 아주 중요 — 설명");
    expect(md).toContain("- **가 — 나** — 줄표가 든 키워드");
    const back = parseSummaryMd(md);
    expect(back.ok && back.data.units[0].keywords).toEqual(kws);
    const json = parseSummaryJson(toSummaryJson(input));
    expect(json.ok && json.data.units[0].keywords).toEqual(kws);
    // level 1 은 JSON 에 level 키를 쓰지 않는다 (기존 내보내기 모양 그대로)
    expect(JSON.stringify(toSummaryJson(input))).not.toContain('"level":1');
  });
  it("기존 데이터(level 없음)는 그대로 읽히고 화면 모양(assemble)에도 level 이 전달된다", () => {
    const b = readSummaryBody({ units: [{ unit_path: "가", keywords: [{ term: "a", star: true }, { term: "b", star: true, level: 2 }] }] });
    expect(b.parts[0].keywords).toEqual([{ term: "a", desc: "", star: true, source: null }, { term: "b", desc: "", star: true, source: null, level: 2 }]);
  });
});
