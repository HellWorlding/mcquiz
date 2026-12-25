import { describe, expect, it } from "vitest";
import { buildRecord, buildSavedExport, docQuestionOf, exportFileBase, fmtKstDate, fmtKstTime, recordFromStat, unitPathOf, unitTitlePathOf, type DocQuestion, type ExportQuestion, type ExportRecord, type QuestionDocWriter } from "./export";

/** 가짜 문서 출력기: domain 은 catalog 를 import 하지 않으므로 받은 문항을 그대로 적는다 (실제 출력기는 application 테스트에서) */
const seen: DocQuestion[][] = [];
const writer: QuestionDocWriter = {
  recordHeading: "풀이 기록",
  toQuestionDoc: (subject, qs) => {
    seen.push([...qs]);
    return qs.map((x) => `### ${x.no}.\n\n${x.prompt}`).join("\n\n") + "\n";
  },
};

const units = [
  { id: "top", no: null, title: "작업형 3유형 통계 검정", parent_id: null },
  { id: "leaf", no: null, title: "핵심 개념 정리", parent_id: "top" },
  { id: "k1", no: 1, title: "기초", parent_id: null },
];

const q = (over: Partial<ExportQuestion> = {}): ExportQuestion => ({
  id: "q1",
  unit_id: "leaf",
  ord: 3,
  prompt: "귀무가설은?\n(두 줄)",
  correct_choice: 1,
  topic: "가설",
  difficulty: "easy",
  trap_types: ["scope_change"],
  tags: [],
  explanation: "H0 는 같다.",
  hint: null,
  source_quote: null,
  source_page: null,
  choices: [
    { ord: 1, text: "평균 = 70", explanation: null },
    { ord: 2, text: "평균 ≠ 70", explanation: null },
  ],
  ...over,
});
const r = (over: Partial<ExportRecord> = {}): ExportRecord => ({
  attempts: 3,
  wrong: 2,
  confused: 1,
  last: false,
  lastAt: "2026-11-26T12:00:00Z",
  wrongPicks: { 2: 2 },
  avgSec: 41,
  saved: false,
  note: "다시 보기",
  ...over,
});

describe("unitPathOf", () => {
  it("최상위부터 말단까지, 번호 없는 제목은 그대로", () => {
    expect(unitPathOf(units, "leaf")).toEqual(["작업형 3유형 통계 검정", "핵심 개념 정리"]);
  });
  it("번호가 있으면 N강 식으로", () => {
    expect(unitPathOf(units, "k1")).toEqual(["1강 - 기초"]);
  });
  it("모르는 단원은 빈 경로", () => {
    expect(unitPathOf(units, null)).toEqual([]);
  });
});

describe("내보내기 형식 v2 (buildSavedExport)", () => {
  const out = buildSavedExport({
    subjectName: "빅데이터분석기사 실기",
    exportedAt: "2026-11-27T01:02:03Z",
    filterLabel: "틀림",
    units,
    rows: [
      { q: q(), r: r() },
      { q: q({ id: "q2", ord: 1, prompt: "두 번째", unit_id: "k1", source_url: "https://example.org/a" }), r: r({ wrong: 0, confused: 0, saved: true, wrongPicks: {}, note: null }) },
    ],
  }, writer);
  const json = out.json as { format: string; version: number; count: number; questions: Record<string, unknown>[] };

  it("format 과 version 2", () => {
    expect(json.format).toBe("mcquiz-saved-export");
    expect(json.version).toBe(2);
    expect(json.count).toBe(2);
  });
  it("JSON 은 문항 반입 형식 + my_record, 많이 틀린 순, unit_path 는 배열", () => {
    const first = json.questions[0];
    expect(first.prompt).toBe("귀무가설은?\n(두 줄)");
    expect(first.unit_path).toEqual(["작업형 3유형 통계 검정", "핵심 개념 정리"]);
    expect(Array.isArray(json.questions[1].unit_path)).toBe(true);
    expect(first.correct_choice).toBe(1);
    expect(first.my_record).toMatchObject({ wrong_count: 2, last_result: "wrong", saved_by_me: false, note: "다시 보기" });
    expect((first.my_record as { wrong_picks: { ord: number; text: string; count: number }[] }).wrong_picks).toEqual([{ ord: 2, text: "평균 ≠ 70", count: 2 }]);
    expect(json.questions[1].my_record).toMatchObject({ wrong_count: 0, saved_by_me: true, last_result: "wrong" });
  });
  it("source_url 은 있을 때만 들어간다 (Markdown 은 풀이 기록 절에)", () => {
    expect("source_url" in json.questions[0]).toBe(false);
    expect(json.questions[1].source_url).toBe("https://example.org/a");
    expect(out.markdown).toContain("출처: https://example.org/a");
  });
  it("D-023 Markdown = # 과목 + 머리말 + 문항 마크다운 문서(단원→번호 순) + 끝의 ## 풀이 기록", () => {
    const md = out.markdown;
    expect(md).toMatch(/^# 빅데이터분석기사 실기\n\nmcquiz 저장함 내보내기 · 기준 2026\.11\.27\. \(KST\) · 문항 2개 · 조건: 틀림\. /);
    // 문서는 출력기에 맡기고 과목 이름은 넘기지 않는다 (# 과목 줄은 내보내기가 머리말과 함께 쓴다)
    const docQs = seen[seen.length - 1];
    expect(docQs.map((x) => x.no)).toEqual([1, 3]); // 1강 - 기초 < 작업형… (단원 경로 순)
    const iDoc = md.indexOf("### 1.");
    const iRecord = md.indexOf("\n## 풀이 기록\n");
    expect(iDoc).toBeGreaterThan(0);
    expect(iRecord).toBeGreaterThan(iDoc);
    const record = md.slice(iRecord);
    expect(record).toContain("### 이 자료로 해 주었으면 하는 것");
    expect(record).toContain("2회 이상 틀림 1개");
    expect(record).toContain("### 단원별");
    expect(record).toContain("- 작업형 3유형 통계 검정 › 핵심 개념 정리 · 3번 (귀무가설은? (두 줄)): 2회 틀림 / 3회 풀이 · 헷갈림 1회");
    expect(record).toContain('오답으로 고른 선지: "평균 ≠ 70" 2회');
    expect(record).toContain("주제: 가설 · 난이도: 하 · 함정: 범위 확대·축소");
    expect(record).toContain("내 메모: 다시 보기");
    expect(record).toContain("조건: 틀림.");
    expect(md).not.toContain("undefined");
    // 문서 앞부분(풀이 기록 앞)에는 기록이 없다
    expect(md.slice(0, iRecord)).not.toContain("다시 보기");
  });
  it("docQuestionOf: 선지는 ord 순, 정답은 위치, 모르는 난이도는 null, 검토 필요·형식", () => {
    const d = docQuestionOf(units, q({ correct_choice: 2, difficulty: "weird", needs_review: true, format: "plain", choices: [{ ord: 2, text: "B", explanation: "b" }, { ord: 1, text: "A", explanation: null }] }));
    expect(d).toEqual({ no: 3, unitPath: ["작업형 3유형 통계 검정", "핵심 개념 정리"], prompt: "귀무가설은?\n(두 줄)", choices: [{ text: "A", explanation: null }, { text: "B", explanation: "b" }], correct: 2, explanation: "H0 는 같다.", difficulty: null, tags: [], needsReview: true, format: "plain", topic: "가설", hint: null, trapTypes: ["scope_change"] });
    expect(docQuestionOf(units, q({ unit_id: null, correct_choice: null })).unitPath).toBeNull();
    expect(docQuestionOf(units, q({ correct_choice: null })).correct).toBeNull();
  });
  it("T-041 docQuestionOf 의 단원 경로는 저장된 제목 그대로 (번호 라벨 `1강 - ` 을 붙이지 않는다 — 재반입 때 같은 단원), 풀이 기록 절은 라벨", () => {
    expect(docQuestionOf(units, q({ unit_id: "k1" })).unitPath).toEqual(["기초"]);
    expect(unitTitlePathOf(units, "leaf")).toEqual(["작업형 3유형 통계 검정", "핵심 개념 정리"]);
    const md = buildSavedExport({ subjectName: "과목", exportedAt: "2026-11-27T01:02:03Z", filterLabel: null, units, rows: [{ q: q({ unit_id: "k1" }), r: r() }] }, writer).markdown;
    expect(seen[seen.length - 1][0].unitPath).toEqual(["기초"]);
    expect(md).toContain("- 1강 - 기초 · 3번");
  });
  it("파일 이름은 과목과 날짜로", () => {
    expect(exportFileBase("English - Oxford Word Skills", "2026-11-27T01:02:03Z")).toBe("mcquiz_English_-_Oxford_Word_Skills_saved_2026-11-27");
  });
});

describe("buildRecord / recordFromStat", () => {
  it("풀이 목록에서 오답 선지·평균 시간·최근 결과를 모은다", () => {
    const rec = buildRecord(
      [
        { selectedOrd: 2, isCorrect: false, confused: true, createdAt: "2026-01-01", elapsedSec: 30 },
        { selectedOrd: null, isCorrect: null, confused: true, createdAt: "2026-01-02", elapsedSec: null },
        { selectedOrd: 1, isCorrect: true, confused: false, createdAt: "2026-01-03", elapsedSec: 50 },
      ],
      true,
      "메모",
    );
    expect(rec).toEqual({ attempts: 2, wrong: 1, confused: 2, last: true, lastAt: "2026-01-03", wrongPicks: { 2: 1 }, avgSec: 40, saved: true, note: "메모" });
  });
  it("집계만으로 만든 기록은 오답 선지를 모른다", () => {
    expect(recordFromStat({ attemptCount: 2, wrongCount: 1, confusedAfter: true, lastCorrect: false, lastGradedAt: "t", saved: false }, null)).toEqual({
      attempts: 2,
      wrong: 1,
      confused: 1,
      last: false,
      lastAt: "t",
      wrongPicks: {},
      avgSec: null,
      saved: false,
      note: null,
    });
    expect(recordFromStat(undefined).attempts).toBe(0);
  });
});

describe("KST 날짜·시각 (런타임 ICU 판과 무관한 모양)", () => {
  it("날짜는 2026.11.27., 시각은 2026. 11. 27. 10:02", () => {
    expect(fmtKstDate("2026-11-27T01:02:03Z")).toBe("2026.11.27.");
    expect(fmtKstTime("2026-11-27T01:02:03Z")).toBe("2026. 11. 27. 10:02");
  });
  it("UTC 15시는 KST 다음 날 0시 (24시로 적지 않는다)", () => {
    expect(fmtKstDate("2026-11-26T15:00:00Z")).toBe("2026.11.27.");
    expect(fmtKstTime("2026-11-26T15:00:00Z")).toBe("2026. 11. 27. 00:00");
    expect(fmtKstTime("2026-12-31T23:59:00Z")).toBe("2027. 01. 01. 08:59");
  });
});
