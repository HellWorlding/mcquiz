import { describe, expect, it } from "vitest";
import { parseRules } from "./parse";
import { difficultyFromDoc, looksLikeQuestionDoc, parseQuestionDoc, pointsFromDoc, pointsText, QUESTION_DOC_RECORD_HEADING, toQuestionDoc, type QuestionDocItem } from "./question-doc";
import type { ParsedQuestion } from "./types";
import { answerList } from "../answer";

const FENCE = "```";

const SPEC_EXAMPLE = `# 데이터베이스
## 2023 국가직
### 7.
다음 중 **정규화**에 대한 설명으로 옳은 것은?

| 형 | 조건 |
|---|---|
| 2NF | 부분 함수 종속 제거 |

- [ ] 선지 1
- [x] 선지 2
- [ ] 선지 3
- [ ] 선지 4

선지 목록 다음 첫 문단 = 문항 해설.

둘째 문단도 문항 해설.
2) 이 문단은 2번 선지 해설.
> 메타: 난이도 3 · 태그 정규화, 조인 · 검토필요 · format plain
`;

describe("QuestionDoc 파서 (parseQuestionDoc)", () => {
  it("D-023 예시 문서: 단원·번호·질문(표)·선지·정답·해설·선지 해설·메타", () => {
    const r = parseQuestionDoc(SPEC_EXAMPLE);
    expect(r.subject).toBe("데이터베이스");
    expect(r.format).toBe("markdown");
    expect(r.questions).toHaveLength(1);
    const q = r.questions[0];
    expect(q.no).toBe(7);
    expect(q.unitPath).toEqual(["2023 국가직"]);
    expect(q.subjectName).toBeNull(); // # 과목 은 반입에 쓰지 않는다
    expect(q.prompt).toBe("다음 중 **정규화**에 대한 설명으로 옳은 것은?\n\n| 형 | 조건 |\n|---|---|\n| 2NF | 부분 함수 종속 제거 |");
    expect(q.choices.map((c) => c.text)).toEqual(["선지 1", "선지 2", "선지 3", "선지 4"]);
    expect(q.correct).toEqual([2]);
    expect(q.explanation).toBe("선지 목록 다음 첫 문단 = 문항 해설.\n\n둘째 문단도 문항 해설.");
    expect(q.choices.map((c) => c.explanation)).toEqual([null, "이 문단은 2번 선지 해설.", null, null]);
    expect(q.difficulty).toBe("hard");
    expect(q.tags).toEqual(["정규화", "조인"]);
    expect(q.needsReview).toBe(true);
    expect(q.format).toBe("plain");
    expect(q.warnings).toEqual([]);
  });

  it("코드 울타리·$$ 블록 안의 `- [ ]` · `###` · `n)` · `> 메타:` 는 본문이다", () => {
    const doc = [
      "### 1.",
      "다음 코드의 출력은?",
      "",
      FENCE + "python",
      "- [ ] 가짜 선지",
      "### 가짜 제목",
      "2) 가짜 해설",
      FENCE,
      "",
      "$$",
      "- [x] x^2",
      "$$",
      "",
      "- [x] 1",
      "- [ ] 2",
      "- [ ] 3",
      "- [ ] 4",
      "",
      "~~~",
      "1) 울타리 안",
      "> 메타: 난이도 1",
      "~~~",
      "",
      "1) 진짜 1번 해설",
    ].join("\n");
    const [q] = parseQuestionDoc(doc).questions;
    expect(q.prompt).toContain("- [ ] 가짜 선지\n### 가짜 제목\n2) 가짜 해설");
    expect(q.prompt).toContain("$$\n- [x] x^2\n$$");
    expect(q.choices.map((c) => c.text)).toEqual(["1", "2", "3", "4"]);
    expect(q.correct).toEqual([1]);
    expect(q.explanation).toBe("~~~\n1) 울타리 안\n> 메타: 난이도 1\n~~~");
    expect(q.choices[0].explanation).toBe("진짜 1번 해설");
    expect(q.difficulty).toBeNull();
  });

  it("5지선다 · 여러 줄 선지(들여쓴 이어 줄, 빈 줄 포함) · 선지 속 코드", () => {
    const doc = [
      "### 2.",
      "고르시오.",
      "",
      "- [ ] 첫 줄",
      "  둘째 줄",
      "",
      "  새 문단",
      "- [ ]",
      "  " + FENCE + "sql",
      "  SELECT 1;",
      "  " + FENCE,
      "- [x] 셋",
      "",
      "- [ ] 넷",
      "- [ ] 다섯",
      "해설 바로 붙음",
    ].join("\n");
    const [q] = parseQuestionDoc(doc).questions;
    expect(q.choices.map((c) => c.text)).toEqual(["첫 줄\n둘째 줄\n\n새 문단", FENCE + "sql\nSELECT 1;\n" + FENCE, "셋", "넷", "다섯"]);
    expect(q.correct).toEqual([3]);
    expect(q.explanation).toBe("해설 바로 붙음");
    expect(q.warnings).toEqual([]);
  });

  it("정답 체크가 없으면 정답 없음, [x] 가 여러 개면 복수 정답 (MA20) · `정답수 n` 은 대조값", () => {
    const none = parseQuestionDoc("### 1.\n질문\n\n- [ ] a\n- [ ] b\n- [ ] c\n- [ ] d\n").questions[0];
    expect(none.correct).toEqual([]);
    expect(none.warnings).toContain("정답이 없습니다. 미리보기에서 지정하세요.");
    const two = parseQuestionDoc("### 1.\n질문\n\n- [x] a\n- [ ] b\n- [X] c\n- [ ] d\n\n> 메타: 정답수 2\n").questions[0];
    expect([two.correct, two.answerCount, two.warnings]).toEqual([[1, 3], 2, []]);
    expect(parseQuestionDoc("### 1.\n질문\n- [x] a\n- [ ] b\n> 메타: 정답수 둘\n").questions[0].warnings[0]).toMatch(/정답수 "둘"/);
  });

  it("선지 2~10개를 그대로 읽는다 (채우기·자르기 없음), 범위 밖이면 경고", () => {
    const r = parseQuestionDoc("### 1.\n선지 없음\n\n### 2.\n하나\n\n- [x] a\n\n### 3.\n여섯\n\n- [x] 1\n- [ ] 2\n- [ ] 3\n- [ ] 4\n- [ ] 5\n- [x] 6\n");
    expect(r.questions).toHaveLength(3);
    expect(r.questions[0].warnings[0]).toBe("1번째 줄: 선지(줄 머리의 체크박스 목록 `- [ ]`)가 없습니다.");
    expect(r.questions[0].choices).toHaveLength(0);
    expect(r.questions[1].warnings[0]).toBe("7번째 줄: 선지가 1개입니다 (2~10개).");
    expect([r.questions[2].choices.length, r.questions[2].correct, r.questions[2].warnings]).toEqual([6, [1, 6], []]);
  });


  it("### 없이 ## 바로 아래 체크박스 목록 = 번호 없는 문항, # / ## 없이 ### 만 있어도 된다", () => {
    const a = parseQuestionDoc("## 3장 > 2절\n질문 A\n\n- [x] 1\n- [ ] 2\n- [ ] 3\n- [ ] 4\n").questions;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ no: null, prompt: "질문 A", unitPath: ["3장", "2절"], correct: [1] });
    const b = parseQuestionDoc("### 9) 제목은 첫 문단\n질문 B\n- [ ] 1\n- [x] 2\n- [ ] 3\n- [ ] 4\n").questions;
    // I5. 제목은 버리지 않고 질문문 첫 문단으로
    expect(b[0]).toMatchObject({ no: 9, prompt: "제목은 첫 문단\n\n질문 B", unitPath: null, correct: [2] });
  });

  it("제목만 있고 본문이 없으면 제목이 질문, 머리말(체크박스 없는 글)은 버린다", () => {
    const r = parseQuestionDoc("total=3\n\n# 과목\n\n머리말 문단\n\n1. 번호 목록\n\n## 단원\n### 1. 가장 큰 수는?\n- [ ] 1\n- [x] 9\n- [ ] 2\n- [ ] 3\n");
    expect(r.questions).toHaveLength(1);
    expect(r.questions[0].prompt).toBe("가장 큰 수는?");
  });

  it(`## ${QUESTION_DOC_RECORD_HEADING} 부터 끝까지는 읽지 않는다`, () => {
    const r = parseQuestionDoc(`### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n\n## ${QUESTION_DOC_RECORD_HEADING}\n\n### 1.\n- [x] 기록 속 가짜\n- [ ] b\n- [ ] c\n- [ ] d\n`);
    expect(r.questions).toHaveLength(1);
    expect(r.questions[0].explanation).toBeNull();
  });

  it("메타: 순서 무관, `,` 구분, 난이도 낱말, 모르는 항목·값은 경고", () => {
    const q = parseQuestionDoc("### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n> 메타: format markdown, 태그 #가, #나, 난이도 상\n> 메타: 출처 교재 · 난이도 아주\n").questions[0];
    expect(q.tags).toEqual(["가", "나"]);
    expect(q.difficulty).toBe("hard");
    expect(q.format).toBe("markdown");
    expect(q.needsReview).toBe(false);
    expect(q.warnings.join("\n")).toMatch(/메타 항목 "출처 교재"/);
    expect(q.warnings.join("\n")).toMatch(/난이도 "아주"/);
    expect(difficultyFromDoc("1")).toBe("easy");
    expect(difficultyFromDoc("4")).toBe("very_hard");
    expect(difficultyFromDoc("최상")).toBe("very_hard");
    expect(difficultyFromDoc("5")).toBeNull();
  });

  it("T-053 공백 없이 붙은 `·` 는 자유 글 키(주제·태그·힌트·함정) 뒤에서 뒤가 아는 키가 아닐 때만 값의 일부 — `주제 정규화·정칙화`, `태그 #a·b` 가 잘리지 않는다", () => {
    const parse = (meta: string) => parseQuestionDoc(`### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n> 메타: ${meta}\n`).questions[0];
    const q = parse("주제 정규화·정칙화 · 태그 #a·b #c · 난이도 2 · 함정 reversal·scope_change");
    expect([q.topic, q.tags, q.difficulty, q.trapTypes, q.warnings]).toEqual(["정규화·정칙화", ["a·b", "c"], "medium", ["reversal", "scope_change"], []]);
    // 태그 항목에 `#` 조각이 붙으면 `·` 대신 공백으로 — `#a·#b` 는 태그 둘 (I-1)
    expect(parse("태그 #a·#b").tags).toEqual(["a", "b"]);
    // 붙은 `·` 뒤라도 아는 키면 나눈다 · 쉼표 뒤 아는 키도
    expect(parse("주제 A·B, 태그 #x · 검토필요")).toMatchObject({ topic: "A·B", tags: ["x"], needsReview: true, warnings: [] });
    // 난이도·format·검토필요 뒤의 붙은 `·` 는 늘 나눈다 — 정상 값을 잃지 않고 모르는 항목은 경고 (I-2)
    const q2 = parse("난이도 2·쪽 7 · 주제 A·쪽 8 · 검토필요·아님");
    expect([q2.difficulty, q2.topic, q2.needsReview]).toEqual(["medium", "A·쪽 8", true]);
    expect(q2.warnings).toEqual(['7번째 줄: 메타 항목 "쪽 7" 를 알 수 없어 무시했습니다 (난이도·배점·태그·주제·함정·힌트·검토필요·format).', '7번째 줄: 메타 항목 "아님" 를 알 수 없어 무시했습니다 (난이도·배점·태그·주제·함정·힌트·검토필요·format).']);
    // 공백·빈 조각은 값에 그대로 (S-2) · ` · ` 로 쓴 함정 라벨은 다시 붙인다 (S-1)
    expect(parse("주제 A ·B · 함정 범위 확대 · 축소, reversal").topic).toBe("A ·B");
    expect(parse("주제 A··B · 함정 범위 확대 · 축소, reversal")).toMatchObject({ topic: "A··B", trapTypes: ["scope_change", "reversal"], warnings: [] });
  });
  it("D-023 메타 주제·함정·힌트, 태그 `#a #\"b, c\"` (# 우선) · 함정은 한글 라벨도, 모르는 코드는 버리고 경고", () => {
    const q = parseQuestionDoc('### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n> 메타: 태그 #가 #"나, 다" · 주제 "쉼표, 주제" · 함정 범위 확대·축소, reversal, 모름 · 힌트 한 줄\n').questions[0];
    expect(q.tags).toEqual(["가", "나, 다"]);
    expect(q.topic).toBe("쉼표, 주제");
    // `·` 는 항목 구분자지만 함정 라벨 자체의 `·`(범위 확대·축소)는 다시 붙인다. 출력기는 코드로 쓴다
    expect(q.trapTypes).toEqual(["scope_change", "reversal"]);
    expect(q.hint).toBe("한 줄");
    expect(q.given?.sort()).toEqual(["hint", "tags", "topic", "trapTypes"]);
    expect(q.warnings.join("\n")).toMatch(/함정 유형 "모름" 는 알려진 코드가 아니라 무시했습니다/);
    const k = parseQuestionDoc("### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n> 메타: 함정 절반만 맞음\n").questions[0];
    expect(k.trapTypes).toEqual(["partial_truth"]);
  });

  it("D-023 `> 힌트:` 블록은 이어지는 `>` 줄까지, 메타 줄에서 끝난다 · 메타 없는 열은 given 에 없다", () => {
    const q = parseQuestionDoc("### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n\n해설\n> 힌트: 첫째\n>\n> 둘째\n> 메타: 난이도 1\n").questions[0];
    expect(q.hint).toBe("첫째\n\n둘째");
    expect(q.explanation).toBe("해설");
    expect(q.difficulty).toBe("easy");
    expect(q.given?.sort()).toEqual(["difficulty", "hint"]);
    const bare = parseQuestionDoc("### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n").questions[0];
    expect(bare.given).toEqual([]);
  });

  it("선지에 없는 번호의 `n)` 줄은 본문으로 두고 경고", () => {
    const q = parseQuestionDoc("### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n\n7) 일곱\n").questions[0];
    expect(q.explanation).toBe("7) 일곱");
    expect(q.warnings[0]).toBe("8번째 줄: 7) 에 해당하는 선지가 없어 본문으로 둡니다.");
  });

  it("I6 looksLikeQuestionDoc: 블록 밖 줄 머리 체크박스 4개 이상 연속, 또는 ### 제목 영역 안에서 2개 이상 연속", () => {
    expect(looksLikeQuestionDoc("질문\n- [ ] a")).toBe(false);
    expect(looksLikeQuestionDoc("질문\n- [ ] a\n- [ ] b\n- [x] c")).toBe(false);
    expect(looksLikeQuestionDoc("질문\n- [ ] a\n  이어 줄\n\n- [ ] b\n- [x] c\n- [ ] d")).toBe(true);
    expect(looksLikeQuestionDoc("- [ ] a\n- [ ] b\n중간 글\n- [x] c\n- [ ] d")).toBe(false);
    expect(looksLikeQuestionDoc("### 1.\n질문\n- [ ] a\n- [x] b")).toBe(true);
    expect(looksLikeQuestionDoc("### 1.\n질문\n- [ ] a\n\n  이어 줄\n- [x] b")).toBe(true);
    // 4차 리뷰: ### 영역 안 체크박스 1개, 다른 절(## 메모)의 체크박스, 사이에 글이 낀 체크박스로는 문서가 아니다
    expect(looksLikeQuestionDoc("### 1.\n질문\n- [ ] a")).toBe(false);
    expect(looksLikeQuestionDoc("### 1.\n질문\n\n## 메모\n- [ ] a\n- [ ] b")).toBe(false);
    expect(looksLikeQuestionDoc("### 1.\n질문\n- [ ] a\n글\n- [ ] b")).toBe(false);
    expect(looksLikeQuestionDoc("- [ ] a\n### 1.\n- [ ] b")).toBe(false);
    expect(looksLikeQuestionDoc("### 1.\n질문\n① 가 ② 나")).toBe(false);
    expect(looksLikeQuestionDoc(`- [ ] a\n- [ ] b\n- [ ] c\n- [ ] d\n`.replace(/^/, `## ${QUESTION_DOC_RECORD_HEADING}\n`))).toBe(false);
    expect(looksLikeQuestionDoc(`${FENCE}\n- [ ] a\n${FENCE}`)).toBe(false);
    // 복수 정답 8: `###` 없는 2·3지 문서는 `##` 단원 아래 [x] 가 든 2개 이상 연속이면 문서 (빈 할 일 목록·제목 없는 3개는 여전히 아님)
    expect(looksLikeQuestionDoc("## 기초\n질문?\n- [x] a\n- [ ] b")).toBe(true);
    expect(looksLikeQuestionDoc("# 과목\n## 1장 > 2절\n질문?\n- [ ] a\n- [x] b\n- [ ] c")).toBe(true);
    expect(looksLikeQuestionDoc("## 메모\n- [ ] a\n- [ ] b\n- [ ] c")).toBe(false);
    expect(looksLikeQuestionDoc("# 제목\n- [x] a\n- [ ] b")).toBe(false);
    expect(looksLikeQuestionDoc("## 기초\n- [x] a\n글\n- [ ] b")).toBe(false);
    expect(parseRules("## 기초\n질문?\n- [x] a\n- [ ] b").questions.map((q) => [q.prompt, q.correct])).toEqual([["질문?", [1]]]);
    expect(looksLikeQuestionDoc("  - [ ] 들여쓴 것")).toBe(false);
    expect(looksLikeQuestionDoc("1. 질문\n1) 가\n2) 나")).toBe(false);
  });
});

describe("복수 정답 문서 (format-multi-answer §A)", () => {
  it("덤프 표본 모양(질문 → 선지 → 해설 → 참고·근거 문단 → n) 선지 해설 → 메타 정답수)을 그대로 읽는다", () => {
    const doc = ["# 지어낸 과목", "## 1장 > 2절", "", "### 12.", "다음 중 연결 지향 프로토콜의 특징을 모두 고르시오. (2개)", "",
      "- [x] 3방향 핸드셰이크로 연결을 연다", "- [ ] 순서 보장이 없다", "- [x] 손실된 세그먼트를 다시 보낸다", "- [ ] 헤더가 8바이트로 고정이다", "- [ ] 브로드캐스트를 지원한다", "- [ ] 연결 없이 보낸다", "",
      "연결 수립과 재전송으로 신뢰성을 보장한다.", "", "참고: 흐름 제어도 한다.", "", "근거: [표준 문서](https://example.com/spec)", "",
      "2) 순서를 보장한다.", "", "> 메타: 정답수 2 · 난이도 2 · 검토필요", ""].join("\n");
    const r = parseQuestionDoc(doc);
    expect(r.warnings).toEqual([]);
    const q = r.questions[0];
    expect(q).toMatchObject({ no: 12, unitPath: ["1장", "2절"], correct: [1, 3], answerCount: 2, difficulty: "medium", needsReview: true, warnings: [] });
    expect(q.choices).toHaveLength(6);
    expect(q.explanation).toBe("연결 수립과 재전송으로 신뢰성을 보장한다.\n\n참고: 흐름 제어도 한다.\n\n근거: [표준 문서](https://example.com/spec)");
    expect(q.choices[1].explanation).toBe("순서를 보장한다.");
    // 출력은 정답 선지마다 [x], 정답수는 적지 않는다(개수는 [x] 로 센다)
    const out = toQuestionDoc(null, [q]);
    expect(out.match(/^- \[x\]/gm)).toHaveLength(2);
    expect(out).not.toContain("정답수");
    expect(parseQuestionDoc(out).questions[0].correct).toEqual([1, 3]);
  });
  it("공백만 있는 줄은 질문문·해설·선지 해설 모두 글자 그대로 왕복한다 — 같은 문항 판정이 글자 비교 (리뷰 PR #159 B1)", () => {
    const q = item({ prompt: "가\n \n나", explanation: "첫\n \n둘", choices: ["a", "b", "c"].map((text, i) => ({ text, explanation: i === 1 ? "x\n \ny" : null })) });
    const back = parseQuestionDoc(toQuestionDoc(null, [q])).questions[0];
    expect([back.prompt, back.explanation, back.choices[1].explanation]).toEqual(["가\n \n나", "첫\n \n둘", "x\n \ny"]);
  });
});

describe("반입 자동 감지 (parseRules)", () => {
  it("체크박스 선지 목록이 있으면 QuestionDoc, 아니면 기존 시험지 텍스트·JSON", () => {
    expect(parseRules(SPEC_EXAMPLE).format).toBe("markdown");
    expect(parseRules("1. 질문은?\n1) 가\n2) 나\n3) 다\n4) 라\n정답: 2").format).toBe("text");
    expect(parseRules('[{"prompt":"p","choices":["a","b","c","d"],"correct":1}]').format).toBe("json");
  });
  it("2차 리뷰: `[` 로 시작·`]` 로 끝나도 JSON 이 아니면 문서 감지를 다시 하고, 문서도 아니면 JSON 오류", () => {
    const doc = `[링크](https://example.test) 로 시작하는 문서\n### 1.\n질문\n${"- [x] a\n- [ ] b\n- [ ] c\n- [ ] d"}\n[끝]`;
    const r = parseRules(doc);
    expect(r.format).toBe("markdown");
    expect(r.questions).toHaveLength(1);
    expect(r.questions[0].correct).toEqual([1]);
    const bad = parseRules('[{"prompt": "깨진 JSON",]');
    expect(bad.format).toBe("none");
    expect(bad.warnings[0]).toMatch(/^JSON 파싱 실패/);
  });
});

// ---- 왕복 불변식 R1 ----

const norm = (s: string | null) => (s === null ? null : s.split("\n").map((l) => l.trimEnd()).join("\n").trim() || null);
const view = (q: QuestionDocItem | ParsedQuestion) => ({
  no: q.no,
  unitPath: q.unitPath?.length ? q.unitPath : null,
  prompt: norm(q.prompt),
  choices: q.choices.map((c) => ({ text: norm(c.text), explanation: norm(c.explanation) })),
  correct: answerList(q.correct),
  explanation: norm(q.explanation),
  difficulty: q.difficulty,
  tags: q.tags,
  needsReview: q.needsReview ?? false,
  format: q.format ?? "markdown",
  topic: norm(q.topic ?? null),
  hint: norm(q.hint ?? null),
  trapTypes: q.trapTypes ?? [],
  points: q.points ?? null,
});

const item = (p: Partial<QuestionDocItem> = {}): QuestionDocItem => ({
  no: 1,
  unitPath: ["단원"],
  prompt: "질문",
  choices: ["가", "나", "다", "라"].map((text) => ({ text, explanation: null })),
  correct: 1,
  explanation: null,
  difficulty: null,
  tags: [],
  ...p,
});

function roundTrip(items: QuestionDocItem[], subject: string | null = "과목") {
  const doc = toQuestionDoc(subject, items);
  const r = parseQuestionDoc(doc);
  return { doc, r };
}

const TABLE = "| 학번 | 이름 |\n|---|---|\n| 1 | 김 |";
const CODE_WITH_MARKERS = `${FENCE}sql\n- [ ] 가짜\n### 가짜\n2) 가짜\n> 메타: 난이도 4\n## ${QUESTION_DOC_RECORD_HEADING}\n${FENCE}`;
const MATH = "$$\n\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}\n$$";

const CASES: [string, QuestionDocItem[]][] = [
  ["기본", [item()]],
  ["표·코드 속 가짜 마커·수식", [item({ prompt: `다음 표와 코드를 보라.\n\n${TABLE}\n\n${CODE_WITH_MARKERS}\n\n${MATH}`, explanation: `${CODE_WITH_MARKERS}\n\n인라인 $$x^2$$ 도`, correct: 3 })]],
  ["5지선다", [item({ choices: ["1", "2", "3", "4", "5"].map((text) => ({ text, explanation: null })), correct: 5 })]],
  ["복수 정답 7지 (MA20)", [item({ choices: ["1", "2", "3", "4", "5", "6", "7"].map((text) => ({ text, explanation: null })), correct: [2, 5, 7] })]],
  ["2지 단일 정답", [item({ choices: ["참", "거짓"].map((text) => ({ text, explanation: null })), correct: [2] })]],
  ["정답 없음", [item({ correct: null })]],
  ["해설 없음, 선지 해설만", [item({ choices: [1, 2, 3, 4].map((n) => ({ text: `선지 ${n}`, explanation: n % 2 ? `${n}번 해설\n\n둘째 문단` : null })) })]],
  ["메타 전부", [item({ difficulty: "very_hard", tags: ["정규화", "조인"], needsReview: true, format: "plain", topic: "제2정규형", trapTypes: ["scope_change", "reversal"], hint: "부분 함수 종속을 떠올려라", points: 2.5 })]],
  ["태그에 공백·쉼표·· · 주제에 쉼표··", [item({ tags: ["a, b", "제 2 정규형", "x·y", "C#"], topic: "정규화, 형식 비교 · 심화" })]],
  ["여러 줄 힌트 (빈 줄·인용·메타처럼 보이는 줄)", [item({ hint: "첫 줄\n\n> 인용\n메타: 가짜\n힌트: 가짜\n  들여쓴 줄", explanation: "> 힌트: 해설 속 가짜" })]],
  ["한글 단원 경로 2단계·번호 없음", [item({ no: null, unitPath: ["2023 국가직", "3장 데이터 모델"] })]],
  [
    "본문 줄이 구조 표시와 겹침 (이스케이프)",
    [
      item({
        prompt: `### 소제목\n- [ ] 할 일 목록\n## ${QUESTION_DOC_RECORD_HEADING}\n\\# 이미 이스케이프`,
        explanation: "- [x] 체크\n1) 번호 목록\n2\\) 이미 막은 것\n> 메타: 글자\n# 제목",
        choices: [
          { text: "a", explanation: "첫 줄\n3) 둘째 줄\n> 메타: 셋째" },
          { text: `${FENCE}js\nlet x = 1;\n${FENCE}`, explanation: `${FENCE}\n코드 해설\n${FENCE}` },
          { text: "여러 줄\n  들여쓴 줄\n\n문단", explanation: "$$\nx\n$$" },
          { text: "d", explanation: null },
        ],
      }),
    ],
  ],
  ["단원 이름에 > 가 있음, 단원 없는 문항이 뒤에", [item({ unitPath: ["A > B", "C"] }), item({ no: 2, unitPath: null }), item({ no: 3, unitPath: ["C"] })]],
  ["줄 끝 공백 두 칸(강제 줄바꿈)", [item({ prompt: "첫 줄  \n둘째 줄" })]],
  [
    "닫히지 않은 울타리·$$ (원문 그대로, 뒤 문항이 삼켜지지 않음)",
    [
      item({
        prompt: "~~~\n예시",
        explanation: `해설\n${FENCE}js\n### 가짜 제목\n- [ ] 가짜`,
        choices: [
          { text: "$$\nx", explanation: "~~~" },
          { text: `1) ${FENCE}\n안`, explanation: `- [ ] ${FENCE}\n둘째\n~~~\n셋째` },
          { text: "\\~~~ 이미 막은 줄", explanation: "\\$$ 막은 수식" },
          { text: "라", explanation: null },
        ],
      }),
      item({ no: 2, prompt: "둘째 문항" }),
    ],
  ],
];

describe("왕복 불변식 R1 (toQuestionDoc → parseQuestionDoc)", () => {
  it.each(CASES)("R1 %s", (_name, items) => {
    const { doc, r } = roundTrip(items);
    expect(r.questions.map(view), doc).toEqual(items.map(view));
    expect(r.subject).toBe("과목");
  });

  it("R1 무작위 문항 500개 (고정 씨앗, 리뷰 반례 조각 포함) · 출력 문서에는 줄 경고가 없다", () => {
    let seed = 20261129;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
    const FRAGS = [
      "평문", "**굵게**", TABLE, CODE_WITH_MARKERS, MATH, "### 제목 같은 줄", "- [ ] 목록 같은 줄", "1) 번호 줄", "> 메타: 메타 같은 줄", "> 인용", "여러\n줄", "$200 은 글자", "`- [ ] 인라인`", "~~~\n## 가짜\n~~~",
      // 리뷰 반례 (B1·I2·S1·S2): 표시 뒤에 블록을 여는 줄, 들여쓴·탭 줄, 끝 구분선, 기록 절 제목, 이미 막은 줄
      `2) ${FENCE}\n- [ ] 가짜\n${FENCE}`, `- [ ] ${FENCE}\n### 가짜\n${FENCE}`, `- [x] 3) $$\nx\n$$`, "    들여쓴 코드\n    둘째", "\t탭 줄", "끝 줄\n---", "***", "\\---", "\\ 막은 공백",
      `## ${QUESTION_DOC_RECORD_HEADING}`, '따옴표 "인용" 글',
      // 4차 리뷰: 닫히지 않은 블록 · 이미 막은 울타리 줄
      "~~~\n예시", `${FENCE}py`, "$$\nx", "\\~~~", `- [ ] \\${FENCE}`,
    ];
    const text = (n: number) => Array.from({ length: n }, () => pick(FRAGS)).join(pick(["\n", "\n\n"]));
    const items: QuestionDocItem[] = Array.from({ length: 500 }, (_, i) => {
      const k = pick([4, 4, 5]);
      return {
        no: pick([i + 1, null, 10000 + i, 123456789]),
        unitPath: pick([null, ["단원 가"], ["단원 가", "소단원 나"], ["Part 3"], [QUESTION_DOC_RECORD_HEADING], ["\\역슬래시", "a > b"], ["줄\n바꿈 단원", " 공백 "], ['"인용" 단원', "x"]]),
        prompt: text(1 + Math.floor(rnd() * 3)),
        choices: Array.from({ length: k }, () => ({ text: text(1 + Math.floor(rnd() * 2)), explanation: pick([null, null, text(1)]) })),
        correct: pick([null, ...Array.from({ length: k }, (_, j) => j + 1)]),
        explanation: pick([null, text(1 + Math.floor(rnd() * 2))]),
        difficulty: pick([null, "easy", "medium", "hard", "very_hard"] as const),
        tags: pick([[], ["가"], ["가", "나 다"], ["a, b", "#x"], ['따옴표 "q"', "역\\슬래시 \\\"", "x·y"], ["줄\n바꿈", "탭\t값", "캐리지\r\n리턴", "\\n 글자"], ["\nfirst", "last\n", "\n", " a "]]),
        topic: pick([null, "주제", "쉼표, 있는 주제", '따옴표 "q", 와 · 가운뎃점', "역\\슬래시", "줄\n바꿈\t탭 주제", "\\n 글자 그대로", "\nfirst", "last\n", "\n", " a "]),
        hint: pick([null, "한 줄 힌트", text(2), "첫 줄\n  메타: 공백 뒤 가짜\n\t힌트: 탭 뒤 가짜"]),
        trapTypes: pick([[], ["scope_change"], ["partial_truth", "reversal"]]),
        needsReview: pick([false, true]),
        format: pick(["markdown", "plain"] as const),
        points: pick([null, 1, 2.5, 4, 100, 0.25]),
      };
    });
    const { doc, r } = roundTrip(items, null);
    expect(r.questions).toHaveLength(500);
    expect(r.warnings).toEqual([]);
    const got = r.questions.map(view);
    const want = items.map(view);
    for (let i = 0; i < want.length; i++) {
      expect(got[i], `#${i + 1}\n${doc.slice(0, 2000)}`).toEqual(want[i]);
      expect(r.questions[i].warnings.filter((w) => !w.startsWith("정답이 없습니다")), `#${i + 1}`).toEqual([]);
    }
    // 같은 문항을 안전 모양(표시를 제 줄에)으로 써도 같다
    const safe = parseQuestionDoc(toQuestionDoc(null, items, { safe: true }));
    expect(safe.questions.map(view)).toEqual(want);
  });

  it("R1 줄 끝 공백 두 칸(강제 줄바꿈)은 view() 의 trimEnd 없이 원문 그대로", () => {
    const prompt = "첫 줄  \n둘째 줄  \n셋째";
    const explanation = "해설 첫 줄  \n둘째";
    const { doc, r } = roundTrip([item({ prompt, explanation, choices: [{ text: "가  \n나", explanation: "선지 해설  \n끝" }, ...choices4(["나", "다", "라"])] })]);
    const q = r.questions[0];
    expect(q.prompt, doc).toBe(prompt);
    expect(q.explanation).toBe(explanation);
    expect(q.choices[0]).toEqual({ text: "가  \n나", explanation: "선지 해설  \n끝" });
  });

  it("출력 모양: 기본값 메타는 생략, 같은 단원은 ## 한 번, 정답은 [x]", () => {
    const doc = toQuestionDoc("과목", [item({ explanation: "해설" }), item({ no: 2, correct: 2, difficulty: "medium", tags: ["t"] })]);
    expect(doc).toBe(
      [
        "# 과목",
        "",
        "## 단원",
        "",
        "### 1.",
        "",
        "질문",
        "",
        "- [x] 가",
        "- [ ] 나",
        "- [ ] 다",
        "- [ ] 라",
        "",
        "해설",
        "",
        "### 2.",
        "",
        "질문",
        "",
        "- [ ] 가",
        "- [x] 나",
        "- [ ] 다",
        "- [ ] 라",
        "",
        "> 메타: 난이도 2 · 태그 #t",
        "",
      ].join("\n"),
    );
  });
});

// ---- 2026-11-29 PR #10 리뷰 반영 ----

const choices4 = (texts: string[] = ["가", "나", "다", "라"]) => texts.map((text) => ({ text, explanation: null as string | null }));
const Q4 = "- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n";

describe("리뷰 반영 (B1·I1~I6·S1~S9)", () => {
  it("B1 선지 `2) ```` · 선지 해설 `- [ ] ```` 뒤의 문항과 풀이 기록이 블록에 삼켜지지 않는다", () => {
    const a = item({ choices: [{ text: `2) ${FENCE}\nx\n${FENCE}`, explanation: `- [ ] ${FENCE}` }, ...choices4(["나", "다", "라"])] });
    const b = item({ no: 2, prompt: "둘째 문항" });
    const doc = toQuestionDoc("과목", [a, b]) + `\n## ${QUESTION_DOC_RECORD_HEADING}\n- 메모: 비밀\n`;
    const r = parseQuestionDoc(doc);
    expect(r.warnings).toEqual([]);
    expect(r.questions).toHaveLength(2);
    expect(r.questions[0].choices.map((c) => c.text)).toEqual([`2) ${FENCE}\nx\n${FENCE}`, "나", "다", "라"]);
    // 닫히지 않은 해설 울타리는 닫지 않고 시작 줄을 막아 원문 그대로 (4차 리뷰)
    expect(r.questions[0].choices[0].explanation).toBe(`- [ ] ${FENCE}`);
    expect(r.questions[1].prompt).toBe("둘째 문항");
    expect(JSON.stringify(r.questions)).not.toContain("비밀");
  });

  it("B1 줄 머리 표시를 반복해 뗀 뒤 블록을 판정한다 (`- [ ] 2) ```` 는 울타리를 연다)", () => {
    const r = parseQuestionDoc(`### 1.\n질문\n- [x] 2) ${FENCE}\n  - [ ] 안\n  ${FENCE}\n- [ ] b\n- [ ] c\n- [ ] d\n`);
    expect(r.questions[0].choices.map((c) => c.text)).toEqual([`2) ${FENCE}\n- [ ] 안\n${FENCE}`, "b", "c", "d"]);
    expect(r.warnings).toEqual([]);
  });

  it("4차 리뷰 R1 닫히지 않은 블록은 닫는 줄을 덧붙이지 않고 시작 줄을 `\\` 로 막는다 (정상적으로 닫힌 블록은 그대로)", () => {
    const { doc, r } = roundTrip([item({ prompt: "~~~\n예시", explanation: `${FENCE}\n닫힌 블록\n${FENCE}` }), item({ no: 2 })]);
    expect(doc).toContain("\n\\~~~\n예시\n");
    expect(doc).toContain(`\n${FENCE}\n닫힌 블록\n${FENCE}\n`);
    expect(r.questions.map((q) => q.prompt)).toEqual(["~~~\n예시", "질문"]);
    expect(r.questions[0].explanation).toBe(`${FENCE}\n닫힌 블록\n${FENCE}`);
    expect(r.warnings).toEqual([]);
    // 사람이 쓴 `\~~~` 는 파서가 `\` 하나를 떼어 글자 ~~~ 로 읽는다 (블록을 열지 않는다)
    expect(parseQuestionDoc(`### 1.\n\\~~~\n질문\n${Q4}`).questions[0].prompt).toBe("~~~\n질문");
  });

  it("I1 닫히지 않은 울타리·$$ 는 줄 번호와 함께 문서 경고 (정상 문서는 경고 없음)", () => {
    const fence = parseQuestionDoc(`### 1.\n질문\n\n${FENCE}sql\nSELECT 1;\n\n${Q4}\n### 2.\n둘째\n${Q4}`);
    expect(fence.warnings).toEqual([`4번째 줄의 코드 울타리(${FENCE})이 닫히지 않았습니다 — 문서 끝까지(뒤 문항·## ${QUESTION_DOC_RECORD_HEADING} 포함)가 그 블록 안 본문이 됩니다. 닫는 줄을 넣으세요.`]);
    const math = parseQuestionDoc(`### 1.\n질문\n${Q4}\n해설\n$$\nx\n`);
    expect(math.warnings[0]).toMatch(/^9번째 줄의 \$\$ 수식 블록이 닫히지 않았습니다/);
    // 풀이 기록 절 안의 닫히지 않은 블록은 보지 않는다
    expect(parseQuestionDoc(`### 1.\n질문\n${Q4}\n## ${QUESTION_DOC_RECORD_HEADING}\n${FENCE}\n`).warnings).toEqual([]);
    expect(parseQuestionDoc(SPEC_EXAMPLE).warnings).toEqual([]);
  });

  it("I2 해설·선지 해설·선지의 첫 줄 들여쓰기(공백·탭)가 그대로 왕복한다", () => {
    const it0 = item({
      explanation: "    들여쓴 코드\n    둘째 줄",
      choices: [
        { text: "  들여쓴 선지", explanation: "\t탭 해설\n둘째" },
        { text: "나", explanation: "    4칸 해설" },
        { text: "다", explanation: null },
        { text: "라", explanation: null },
      ],
    });
    const { doc, r } = roundTrip([it0]);
    const q = r.questions[0];
    expect(q.explanation, doc).toBe("    들여쓴 코드\n    둘째 줄");
    expect(q.choices.map((c) => c.text)).toEqual(["  들여쓴 선지", "나", "다", "라"]);
    expect(q.choices.map((c) => c.explanation)).toEqual(["\t탭 해설\n둘째", "    4칸 해설", null, null]);
    expect(doc).toContain("\n\\    들여쓴 코드\n    둘째 줄\n");
    expect(q.warnings).toEqual([]);
  });

  it("I3 메타에 format 이 없으면 format 은 미지정(undefined), 있으면 그 값", () => {
    expect(parseQuestionDoc(`### 1.\n질문\n${Q4}`).questions[0].format).toBeUndefined();
    expect(parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: format plain\n`).questions[0].format).toBe("plain");
    const bad = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: format html\n`).questions[0];
    expect(bad.format).toBeUndefined();
    expect(bad.warnings.join("\n")).toMatch(/format 은 "markdown" 또는 "plain"/);
  });

  it("I4 메타 ` · `(양쪽 공백)는 늘 항목을 나누고, 모르는 키는 어느 자리든 경고 (`,` 뒤 아는 키도 나뉜다)", () => {
    const q = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 난이도 2 · 출처 교재 · 태그 a, b, 주제 정규화 · 쪽 7\n`).questions[0];
    expect(q.difficulty).toBe("medium");
    expect(q.tags).toEqual(["a", "b"]);
    expect(q.topic).toBe("정규화");
    expect(q.warnings.filter((w) => w.includes("메타 항목"))).toEqual([
      '7번째 줄: 메타 항목 "출처 교재" 를 알 수 없어 무시했습니다 (난이도·배점·태그·주제·함정·힌트·검토필요·format).',
      '7번째 줄: 메타 항목 "쪽 7" 를 알 수 없어 무시했습니다 (난이도·배점·태그·주제·함정·힌트·검토필요·format).',
    ]);
  });

  it("I5 `### 7. 제목` 의 제목은 질문문 첫 문단, 본문이 없으면 제목이 질문문", () => {
    const r = parseQuestionDoc(`### 7. 다음 중 옳은 것은?\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n${Q4}\n### 8. 제목만\n${Q4}`);
    expect(r.questions.map((q) => q.prompt)).toEqual(["다음 중 옳은 것은?\n\n| a | b |\n|---|---|\n| 1 | 2 |", "제목만"]);
  });

  it("4차 리뷰 I6 `### 기출문제` + ①②③④ 2문항 + `## 메모` 아래 체크박스 1개는 시험지 파서로 간다", () => {
    const exam = "### 기출문제\n\n1. 다음 중 옳은 것은?\n① 가 ② 나 ③ 다 ④ 라\n\n2. 다음 중 틀린 것은?\n① 하나\n② 둘\n③ 셋\n④ 넷\n\n## 메모\n- [ ] 메모";
    expect(looksLikeQuestionDoc(exam)).toBe(false);
    const r = parseRules(exam);
    expect(r.format).toBe("text");
    expect(r.questions).toHaveLength(2);
  });

  it("I6 ①②③④ 시험지 2문항 + `- [ ] 메모` 한 줄은 시험지 파서로 간다", () => {
    const exam = "1. 다음 중 옳은 것은?\n① 가 ② 나 ③ 다 ④ 라\n\n2. 다음 중 틀린 것은?\n① 하나\n② 둘\n③ 셋\n④ 넷\n\n- [ ] 메모";
    expect(looksLikeQuestionDoc(exam)).toBe(false);
    const r = parseRules(exam);
    expect(r.format).toBe("text");
    expect(r.questions).toHaveLength(2);
  });

  it("S1 해설·선지 해설 끝의 `---`·`***` 는 본문 (출력기가 `\\---` 로 막고, 중간 구분선은 그대로)", () => {
    const it0 = item({ explanation: "위\n\n---\n\n아래\n\n---", choices: [{ text: "가", explanation: "해설\n***" }, ...choices4(["나", "다", "라"])] });
    const { doc, r } = roundTrip([it0, item({ no: 2 })]);
    expect(r.questions[0].explanation).toBe("위\n\n---\n\n아래\n\n---");
    expect(r.questions[0].choices[0].explanation).toBe("해설\n***");
    expect(doc).toContain("위\n\n---\n\n아래\n\n\\---\n");
    // 사람이 문항 사이에 둔 구분선은 여전히 버린다
    expect(parseQuestionDoc(`### 1.\n질문\n${Q4}\n해설\n\n---\n\n### 2.\n질문\n${Q4}`).questions[0].explanation).toBe("해설");
  });

  it("S2 단원 이름 `풀이 기록`·맨 앞 `\\` 는 막아서 쓰고 그대로 읽는다", () => {
    const { doc, r } = roundTrip([item({ unitPath: [QUESTION_DOC_RECORD_HEADING] }), item({ no: 2, unitPath: ["\\역슬래시", "> 꺾쇠"] }), item({ no: 3 })]);
    expect(doc).toContain(`## \\${QUESTION_DOC_RECORD_HEADING}\n`);
    expect(r.questions.map((q) => q.unitPath)).toEqual([[QUESTION_DOC_RECORD_HEADING], ["\\역슬래시", "> 꺾쇠"], ["단원"]]);
  });

  it("4차 리뷰 단원 경로 요소의 줄바꿈·`>`·앞뒤 공백은 따옴표 값으로 쓰고 그대로 읽는다 (없는 요소는 지금처럼)", () => {
    const paths = [["제1장\n보충", "2절"], ["A > B", " 앞뒤 공백 ", "C"], ['"인용" 단원', '따옴표 "안"', "역\\슬래시"], [QUESTION_DOC_RECORD_HEADING, "줄\r\n바꿈"]];
    const { doc, r } = roundTrip(paths.map((unitPath, i) => item({ no: i + 1, unitPath })));
    const heads = doc.split("\n").filter((l) => /^##(?!#)/.test(l));
    expect(heads).toEqual(['## "제1장\\n보충" > 2절', '## "A > B" > " 앞뒤 공백 " > C', '## "\\"인용\\" 단원" > 따옴표 "안" > 역\\슬래시', `## ${QUESTION_DOC_RECORD_HEADING} > "줄\\r\\n바꿈"`]);
    expect(r.questions.map((q) => q.unitPath)).toEqual(paths);
    // 사람이 쓴 옛 모양 `\>` 도, 따옴표 뒤에 글이 더 있는 요소(따옴표 값 아님)도 그대로
    expect(parseQuestionDoc(`## A \\> B > "C" 뒤\n${Q4}`).questions[0].unitPath).toEqual(["A > B", '"C" 뒤']);
    expect(parseQuestionDoc(`## "" > " " > x >\n${Q4}`).questions[0].unitPath).toEqual([" ", "x"]);
  });

  it("S3 주제·태그의 `\"`·`\\` 는 `\\` 로 막아 그대로 왕복, 빈 문자열 태그만 쓰지 않는다 (공백만인 태그는 따옴표로)", () => {
    const it0 = item({ tags: ['따옴표 "q"', "역\\슬래시 \\\"", "", "  "], topic: '그는 "예", 라고' });
    const { doc, r } = roundTrip([it0]);
    expect(doc).toContain('> 메타: 태그 #"따옴표 \\"q\\"" #"역\\\\슬래시 \\\\\\"" #"  " · 주제 "그는 \\"예\\", 라고"');
    expect(r.questions[0].tags).toEqual(['따옴표 "q"', "역\\슬래시 \\\"", "  "]);
    expect(r.questions[0].topic).toBe('그는 "예", 라고');
    expect(r.questions[0].warnings).toEqual([]);
  });

  it("S4 문항 번호는 9자리까지", () => {
    const r = parseQuestionDoc(`### 12345.\n질문\n${Q4}\n### 123456789\n질문\n${Q4}`);
    expect(r.questions.map((q) => [q.no, q.prompt])).toEqual([[12345, "질문"], [123456789, "질문"]]);
  });

  it("S5 함정 값은 코드 목록 — `,` 뒤의 아는 키도 나누지 않는다", () => {
    const q = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 함정 reversal, 주제 이탈 · 난이도 1\n`).questions[0];
    expect(q.trapTypes).toEqual(["reversal"]);
    expect(q.topic).toBeNull();
    expect(q.difficulty).toBe("easy");
    expect(q.warnings.join("\n")).toMatch(/함정 유형 "주제 이탈"/);
  });

  it("S6·S7 문항 상한을 넘으면 그 뒤 줄은 읽지 않고 오류 (stoppedAtLine) · 태그 12만 개도 예외 없음", () => {
    const three = `### 1.\n질문\n${Q4}\n### 2.\n질문\n${Q4}\n### 3.\n질문\n${Q4}`;
    expect(parseQuestionDoc(three, { maxQuestions: 3 }).questions).toHaveLength(3);
    const over = parseQuestionDoc(three, { maxQuestions: 2 });
    expect(over).toMatchObject({ questions: [], format: "none", error: "문항이 2개를 넘습니다. 나눠 보내세요." });
    expect(parseRules(three.replace(/### \d\./g, "###"), { maxQuestions: 1 }).error).toBe("문항이 1개를 넘습니다. 나눠 보내세요.");

    // 2MB: 501번째 ### 제목(501번째 줄)을 만나는 즉시 멈춘다 — 그 문항의 본문과 나머지 49만여 줄은 읽지 않는다
    const huge = "###\n".repeat(500_000);
    const r = parseQuestionDoc(huge);
    expect(r.error).toBe("문항이 500개를 넘습니다. 나눠 보내세요.");
    expect(r.stoppedAtLine).toBe(501);
    expect(parseQuestionDoc(huge, { maxQuestions: 100 }).stoppedAtLine).toBe(101);
    // 4번째 문항의 제목(22번째 줄 ### 4.)에서 멈춘다 — 그 뒤의 닫히지 않은 울타리는 읽지 않아 경고가 없다
    expect(parseQuestionDoc(`${three}\n### 4.\n${FENCE}\n`, { maxQuestions: 3 })).toMatchObject({ warnings: ["문항이 3개를 넘습니다. 나눠 보내세요."], stoppedAtLine: 22 });
    // 마지막 문항이 상한을 넘어도 그 제목 줄(15번째 줄 ### 3.)에서 멈춘다
    expect(parseQuestionDoc(three, { maxQuestions: 2 }).stoppedAtLine).toBe(15);
    expect(parseQuestionDoc(three, { maxQuestions: 3 }).stoppedAtLine).toBeUndefined();
    // 제목 없는 문항(## 단원 뒤)은 첫 선지 줄에서 판정한다 — 선지 없는 ## 영역은 문항이 아니라 세지 않는다
    const untitled = `## 가\n질문\n${Q4}## 나\n설명만\n## 다\n질문\n${Q4}`;
    expect(parseQuestionDoc(untitled, { maxQuestions: 2 }).questions).toHaveLength(2);
    expect(parseQuestionDoc(untitled, { maxQuestions: 1 })).toMatchObject({ error: "문항이 1개를 넘습니다. 나눠 보내세요.", stoppedAtLine: 11 });

    const tags = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 태그 ${"#t ".repeat(120_000)}\n`).questions[0].tags;
    expect(tags).toHaveLength(120_000);
  });

  it("S8 모르는 난이도는 경고하고 given 에서 뺀다 (덮어쓰기 때 기존 값 유지)", () => {
    const q = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 난이도 아주 · 태그 a\n`).questions[0];
    expect(q.difficulty).toBeNull();
    expect(q.given).toEqual(["tags"]);
    expect(q.warnings.join("\n")).toMatch(/난이도 "아주" 를 알 수 없어 무시했습니다 — 덮어쓰기면 기존 값 유지/);
  });

  it("4차 리뷰 S8 `난이도 constructor` 같은 상속 키는 모르는 값 — 경고하고 기존 값 유지", () => {
    for (const v of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(difficultyFromDoc(v), v).toBeNull();
      const q = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 난이도 ${v}\n`).questions[0];
      expect(q.difficulty, v).toBeNull();
      expect(q.given, v).toEqual([]);
      expect(q.warnings.join("\n"), v).toMatch(new RegExp(`난이도 "${v}" 를 알 수 없어 무시했습니다 — 덮어쓰기면 기존 값 유지`));
    }
  });

  it("4차 리뷰 힌트 이어 줄이 공백 뒤 `메타:`·`힌트:` 로 시작하면 `> \\  메타:` 로 막고 그대로 읽는다", () => {
    const hint = "첫 줄\n  메타: 가짜\n\t힌트: 가짜\n \\메타: 공백 뒤 역슬래시(막지 않음)\n\\  메타: 막은 공백\n  보통 들여쓴 줄";
    const { doc, r } = roundTrip([item({ hint, difficulty: "easy" })]);
    expect(doc).toContain("\n> \\  메타: 가짜\n> \\\t힌트: 가짜\n>  \\메타: 공백 뒤 역슬래시(막지 않음)\n> \\\\  메타: 막은 공백\n>   보통 들여쓴 줄\n");
    const q = r.questions[0];
    expect(q.hint).toBe(hint);
    expect(q.difficulty).toBe("easy");
    expect(q.warnings).toEqual([]);
    // 사람이 쓴 `> \ 메타:` 도 힌트 본문
    expect(parseQuestionDoc(`### 1.\n질문\n${Q4}> 힌트: 가\n> \\ 메타: 나\n`).questions[0]).toMatchObject({ hint: "가\n 메타: 나", difficulty: null });
  });

  it("S9 힌트가 둘이면(블록 둘 · 메타 힌트 + 블록) 이어 붙이고 경고", () => {
    const q = parseQuestionDoc(`### 1.\n질문\n${Q4}> 힌트: 첫째\n\n> 힌트: 둘째\n> 이어서\n`).questions[0];
    expect(q.hint).toBe("첫째\n\n둘째\n이어서");
    expect(q.warnings).toContain("9번째 줄: 힌트가 둘 이상입니다. 이어 붙였습니다.");
    const m = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 힌트 한 줄\n> 힌트: 블록\n`).questions[0];
    expect(m.hint).toBe("한 줄\n\n블록");
  });

  it("R1 안전 모양(opts.safe: 표시를 제 줄에)도 같은 문항으로 읽힌다", () => {
    for (const [name, items] of CASES) expect(parseQuestionDoc(toQuestionDoc("과목", items, { safe: true })).questions.map(view), name).toEqual(items.map(view));
  });
});

// ---- 2026-11-29 PR #10 CodeRabbit 2차 ----

describe("리뷰 반영 2차", () => {
  it("태그·주제의 줄바꿈·탭은 따옴표 안 `\\n`·`\\r`·`\\t` 로 — 메타 줄은 한 물리 줄, 그대로 왕복", () => {
    const it0 = item({ tags: ["줄\n바꿈", "탭\tx", "평범"], topic: "첫 줄\r\n둘째\t칸" });
    const { doc, r } = roundTrip([it0]);
    const meta = doc.split("\n").filter((l) => l.startsWith("> 메타:"));
    expect(meta).toEqual(['> 메타: 태그 #"줄\\n바꿈" #"탭\\tx" #평범 · 주제 "첫 줄\\r\\n둘째\\t칸"']);
    expect(r.questions[0].tags).toEqual(["줄\n바꿈", "탭\tx", "평범"]);
    expect(r.questions[0].topic).toBe("첫 줄\r\n둘째\t칸");
    // 따옴표로 싼 값은 앞뒤 줄바꿈·공백을 떼지 않는다 (줄바꿈·공백만인 값도 보존, 빈 문자열 태그만 생략)
    const edge = roundTrip([item({ tags: ["\nfirst", "last\n", "\n", " a ", ""], topic: "\n" })]).r.questions[0];
    expect(edge.tags).toEqual(["\nfirst", "last\n", "\n", " a "]);
    expect(edge.topic).toBe("\n");
    expect(roundTrip([item({ topic: " a " })]).r.questions[0].topic).toBe(" a ");
    // 따옴표 밖의 `\n` 은 글자 그대로, 따옴표 안의 `\\n` 은 글자 `\n`
    const q = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 주제 a\\nb · 태그 #"x\\\\ny"\n`).questions[0];
    expect(q.topic).toBe("a\\nb");
    expect(q.tags).toEqual(["x\\ny"]);
  });

  it("단원 없는 문항은 `##` 빈 단원 줄 아래에 쓴다 (첫 문항이어도) · 단원 없음으로 읽힌다", () => {
    const { doc, r } = roundTrip([item({ unitPath: null }), item({ no: 2 }), item({ no: 3, unitPath: null })], null);
    expect(doc.split("\n").filter((l) => /^##(?!#)/.test(l))).toEqual(["##", "## 단원", "##"]);
    expect(doc.startsWith("##\n")).toBe(true);
    expect(r.questions.map((q) => q.unitPath)).toEqual([null, ["단원"], null]);
  });

  it("값 없는 `format` 메타는 무시하고 경고 (format 미지정 — 덮어쓰기면 기존 값 유지)", () => {
    for (const m of ["format", "형식", "format  · 난이도 1"]) {
      const q = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: ${m}\n`).questions[0];
      expect(q.format, m).toBeUndefined();
      expect(q.warnings.join("\n"), m).toMatch(/7번째 줄: format 값이 비어 있어 무시했습니다/);
    }
  });

  it("모르는 함정 코드는 버리고 경고 — 하나도 못 읽으면 given 에서 빼고(기존 값 유지), 빈 값은 지움", () => {
    const none = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 함정 모름, 몰라\n`).questions[0];
    expect(none.trapTypes).toEqual([]);
    expect(none.given).toEqual([]);
    expect(none.warnings.filter((w) => w.includes("함정 유형"))).toHaveLength(2);
    const some = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 함정 모름, reversal\n`).questions[0];
    expect(some.trapTypes).toEqual(["reversal"]);
    expect(some.given).toEqual(["trapTypes"]);
    const empty = parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: 함정\n`).questions[0];
    expect(empty.given).toEqual(["trapTypes"]);
  });
});

describe("T-071 메타 `배점` (points)", () => {
  const meta = (m: string) => parseQuestionDoc(`### 1.\n질문\n${Q4}> 메타: ${m}\n`).questions[0];

  it("2.5·4·소수·영문 별칭 points 를 읽고 given 에 넣는다", () => {
    for (const [m, want] of [["배점 2.5", 2.5], ["배점 4", 4], ["배점 100", 100], ["points 0.5", 0.5], ["난이도 2 · 배점 3 · 태그 a", 3]] as const) {
      const q = meta(m);
      expect(q.points, m).toBe(want);
      expect(q.given, m).toContain("points");
      expect(q.warnings, m).toEqual([]);
    }
  });

  it("범위 밖(0, 101)·숫자 아님·빈 값은 경고하고 given 에서 뺀다 (덮어쓰기면 기존 값 유지)", () => {
    for (const v of ["0", "101", "-1", "두점", "2점", "2,5", ""]) {
      const q = meta(`배점 ${v} · 태그 a`);
      expect(q.points, v).toBeNull();
      expect(q.given, v).toEqual(["tags"]);
      expect(q.warnings.join("\n"), v).toMatch(/7번째 줄: 배점 ".*" 를 알 수 없어 무시했습니다 — 덮어쓰기면 기존 값 유지/);
    }
  });

  it("메타에 배점이 없으면 points 는 null 이고 given 에 없다 (덮어쓰기 때 기존 값 유지)", () => {
    const q = meta("난이도 1");
    expect(q.points).toBeNull();
    expect(q.given).toEqual(["difficulty"]);
  });

  it("내보내기: 정수는 `배점 2`, 소수는 `배점 2.5` · 없으면 생략 · 왕복 동일", () => {
    expect(toQuestionDoc(null, [item({ points: 2 })])).toContain("> 메타: 배점 2\n");
    expect(toQuestionDoc(null, [item({ points: 2.5, difficulty: "hard" })])).toContain("> 메타: 난이도 3 · 배점 2.5\n");
    expect(toQuestionDoc(null, [item({ points: null })])).not.toContain("배점");
    const items = [item({ points: 2.5 }), item({ no: 2, points: 4 }), item({ no: 3 })];
    const { doc, r } = roundTrip(items);
    expect(r.questions.map(view), doc).toEqual(items.map(view));
    expect(parseQuestionDoc(toQuestionDoc(null, r.questions)).questions.map(view)).toEqual(items.map(view));
  });
});

describe("배점 표기", () => {
  it("아주 작은 소수도 지수 없이 쓰고 다시 읽힌다", () => {
    expect(pointsText(0.0000001)).toBe("0.0000001");
    expect(pointsText(2.5)).toBe("2.5");
    expect(pointsText(4)).toBe("4");
    expect(pointsFromDoc(pointsText(0.0000001))).toBe(0.0000001);
  });
});
