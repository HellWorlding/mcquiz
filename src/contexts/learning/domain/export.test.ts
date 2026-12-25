import { describe, expect, it } from "vitest";
import { buildRecord, buildSavedExport, docQuestionOf, exportCorrectOrds, exportFileBase, exportQuestionJson, fmtKstDate, fmtKstTime, questionMarkdownLines, recordFromStat, recordLine, unitPathOf, unitTitlePathOf, type DocQuestion, type ExportQuestion, type ExportRecord, type QuestionDocWriter } from "./export";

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
        { selectedOrds: [2], isCorrect: false, confused: true, createdAt: "2026-01-01", elapsedSec: 30 },
        { selectedOrds: [], isCorrect: null, confused: true, createdAt: "2026-01-02", elapsedSec: null },
        { selectedOrds: [1], isCorrect: true, confused: false, createdAt: "2026-01-03", elapsedSec: 50 },
      ],
      true,
      "메모",
    );
    expect(rec).toEqual({ attempts: 2, wrong: 1, confused: 2, last: true, lastAt: "2026-01-03", wrongPicks: { 2: 1 }, avgSec: 40, saved: true, note: "메모" });
  });
  it("복수 선택 오답 풀이는 고른 선지마다 wrongPicks +1", () => {
    const rec = buildRecord([{ selectedOrds: [1, 2], isCorrect: false, confused: false, createdAt: "2026-01-01", elapsedSec: null }, { selectedOrds: [2, 4], isCorrect: false, confused: false, createdAt: "2026-01-02", elapsedSec: null }], false, null);
    expect(rec).toMatchObject({ attempts: 2, wrong: 2, wrongPicks: { 1: 1, 2: 2, 4: 1 } });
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

describe("복수 정답 (PRD-multi-answer §5.4, MA21)", () => {
  // 선지의 정답 표시(is_correct)가 정답의 원본이다. 2·4 가 정답, correct_choice 는 MA9 값(null)
  const marked = (correct: number[]) => [4, 3, 2, 1].map((ord) => ({ ord, text: `선지 ${ord}`, explanation: correct.includes(ord) ? `해설 ${ord}` : null, is_correct: correct.includes(ord) }));
  const multi = q({ correct_choice: null, explanation: null, choices: marked([2, 4]) });
  const single = q({ correct_choice: 3, explanation: null, choices: marked([3]) });
  const pickedWrong = r({ wrongPicks: { 1: 1, 2: 2, 4: 1 } });

  it("exportCorrectOrds: 선지의 정답 표시로 계산, 표시가 없으면 옛 correct_choice 하나", () => {
    expect(exportCorrectOrds(multi)).toEqual([2, 4]);
    expect(exportCorrectOrds(single)).toEqual([3]);
    expect(exportCorrectOrds(q({ choices: marked([]) }))).toEqual([]);
    expect(exportCorrectOrds(q({ correct_choice: 2 }))).toEqual([2]);
    expect(exportCorrectOrds(q({ correct_choice: null }))).toEqual([]);
  });
  it("MA21 단일 정답·정답 없음 JSON 은 지금 모양 그대로 (correct_choices 없음, 선지에 is_correct 를 싣지 않음)", () => {
    const keys = ["subject", "unit_path", "no", "prompt", "topic", "difficulty", "trap_types", "tags", "correct_choice", "explanation", "hint", "source_quote", "source_page", "choices", "my_record"];
    const one = exportQuestionJson("과목", units, { q: single, r: r() });
    expect(Object.keys(one)).toEqual(keys);
    expect(one.correct_choice).toBe(3);
    expect(one.choices).toEqual([4, 3, 2, 1].map((ord) => ({ ord, text: `선지 ${ord}`, explanation: ord === 3 ? "해설 3" : null })));
    const none = exportQuestionJson("과목", units, { q: q({ correct_choice: null, choices: marked([]) }), r: r() });
    expect(Object.keys(none)).toEqual(keys);
    expect(none.correct_choice).toBeNull();
    // 옛 모양 입력(정답 표시 없는 선지)도 같은 결과
    expect(exportQuestionJson("과목", units, { q: q(), r: r() })).toMatchObject({ correct_choice: 1 });
    expect(exportQuestionJson("과목", units, { q: q(), r: r() })).not.toHaveProperty("correct_choices");
  });
  it("복수 정답 JSON: correct_choice 는 null(MA9), correct_choices 를 correct_choice 바로 뒤에 덧붙인다. 버전은 2 그대로", () => {
    const j = exportQuestionJson("과목", units, { q: multi, r: pickedWrong });
    const keys = Object.keys(j);
    expect(keys.indexOf("correct_choices")).toBe(keys.indexOf("correct_choice") + 1);
    expect(j).toMatchObject({ correct_choice: null, correct_choices: [2, 4] });
    expect((j.choices as object[]).every((c) => !("is_correct" in c))).toBe(true);
    // wrong_picks 는 §5.4 정의대로 틀린 풀이에서 고른 선지 전부 (정답 선지 포함)
    expect((j.my_record as { wrong_picks: { ord: number }[] }).wrong_picks.map((w) => w.ord)).toEqual([2, 1, 4]);
    const out = buildSavedExport({ subjectName: "과목", exportedAt: "2026-12-25T00:00:00Z", filterLabel: null, units, rows: [{ q: multi, r: pickedWrong }] }, writer);
    expect((out.json as { version: number }).version).toBe(2);
  });
  it("Markdown 요약: 정답 선지마다 ← 정답, 틀린 풀이에서 고른 정답 선지를 오답으로 적지 않는다 (PR #155 검토 사소 7)", () => {
    const L = questionMarkdownLines(units, { q: multi, r: pickedWrong });
    expect(L).toContain("  - 1) 선지 1  ← 오답으로 1회 고름");
    expect(L).toContain("  - 2) 선지 2  ← 정답");
    expect(L).toContain("  - 3) 선지 3");
    expect(L).toContain("  - 4) 선지 4  ← 정답");
    // 문항 해설이 없으면 정답 선지 해설들을 잇는다
    expect(L).toContain("- 해설: 해설 2 / 해설 4");
    // 단일 정답은 그대로
    const S = questionMarkdownLines(units, { q: single, r: r({ wrongPicks: { 1: 2 } }) });
    expect(S).toContain("  - 1) 선지 1  ← 오답으로 2회 고름");
    expect(S).toContain("  - 3) 선지 3  ← 정답");
    expect(S).toContain("- 해설: 해설 3");
  });
  it("풀이 기록 줄: 오답으로 고른 선지에 정답 선지를 넣지 않는다", () => {
    const line = recordLine(units, { q: multi, r: pickedWrong });
    expect(line).toContain('오답으로 고른 선지: "선지 1" 1회');
    expect(line).not.toContain('"선지 2"');
    expect(line).not.toContain('"선지 4"');
    // 정답 선지만 고른 틀린 풀이(일부만 고름)는 오답 선지 줄이 없다
    expect(recordLine(units, { q: multi, r: r({ wrongPicks: { 2: 1 } }) })).not.toContain("오답으로 고른 선지");
  });
  it("docQuestionOf: 복수 정답은 ord 순 위치 목록(MA20), 단일은 숫자, 없으면 null", () => {
    expect(docQuestionOf(units, multi).correct).toEqual([2, 4]);
    expect(docQuestionOf(units, single).correct).toBe(3);
    expect(docQuestionOf(units, q({ correct_choice: null, choices: marked([]) })).correct).toBeNull();
    // 선지 ord 가 1부터 이어지지 않아도 위치로 바꾼다
    const gap = q({ correct_choice: null, choices: [{ ord: 5, text: "e", explanation: null, is_correct: true }, { ord: 2, text: "b", explanation: null, is_correct: false }, { ord: 3, text: "c", explanation: null, is_correct: true }] });
    expect(docQuestionOf(units, gap)).toMatchObject({ choices: [{ text: "b" }, { text: "c" }, { text: "e" }], correct: [2, 3] });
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
