import { describe, expect, it } from "vitest";
import { parseRules } from "./parse";
import { difficultyFromDoc, looksLikeQuestionDoc, parseQuestionDoc, QUESTION_DOC_RECORD_HEADING, toQuestionDoc, type QuestionDocItem } from "./question-doc";
import type { ParsedQuestion } from "./types";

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
    expect(q.correct).toBe(2);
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
    expect(q.correct).toBe(1);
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
    expect(q.correct).toBe(3);
    expect(q.explanation).toBe("해설 바로 붙음");
    expect(q.warnings).toEqual([]);
  });

  it("정답 체크가 없으면 correct=null, 둘 이상이면 줄 번호와 함께 문제로", () => {
    const none = parseQuestionDoc("### 1.\n질문\n\n- [ ] a\n- [ ] b\n- [ ] c\n- [ ] d\n").questions[0];
    expect(none.correct).toBeNull();
    expect(none.warnings).toContain("정답이 없습니다. 미리보기에서 지정하세요.");
    const two = parseQuestionDoc("### 1.\n질문\n\n- [x] a\n- [ ] b\n- [X] c\n- [ ] d\n").questions[0];
    expect(two.correct).toBeNull();
    expect(two.warnings[0]).toBe("6번째 줄: 정답 표시 [x] 가 2개입니다. 하나만 체크하세요.");
  });

  it("선지가 없거나 3개면 경고 (줄 번호), 6개면 5개까지", () => {
    const r = parseQuestionDoc("### 1.\n선지 없음\n\n### 2.\n셋뿐\n\n- [x] a\n- [ ] b\n- [ ] c\n\n### 3.\n여섯\n\n- [x] 1\n- [ ] 2\n- [ ] 3\n- [ ] 4\n- [ ] 5\n- [ ] 6\n");
    expect(r.questions).toHaveLength(3);
    expect(r.questions[0].warnings[0]).toBe("1번째 줄: 선지(줄 머리의 체크박스 목록 `- [ ]`)가 없습니다.");
    expect(r.questions[1].warnings[0]).toBe("7번째 줄: 선지가 3개뿐입니다 (4~5개).");
    expect(r.questions[1].choices).toHaveLength(4);
    expect(r.questions[2].choices).toHaveLength(5);
  });

  it("### 없이 ## 바로 아래 체크박스 목록 = 번호 없는 문항, # / ## 없이 ### 만 있어도 된다", () => {
    const a = parseQuestionDoc("## 3장 > 2절\n질문 A\n\n- [x] 1\n- [ ] 2\n- [ ] 3\n- [ ] 4\n").questions;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ no: null, prompt: "질문 A", unitPath: ["3장", "2절"], correct: 1 });
    const b = parseQuestionDoc("### 9) 제목은 무시\n질문 B\n- [ ] 1\n- [x] 2\n- [ ] 3\n- [ ] 4\n").questions;
    expect(b[0]).toMatchObject({ no: 9, prompt: "질문 B", unitPath: null, correct: 2 });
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

  it("D-023 메타 주제·함정·힌트, 태그 `#a #\"b, c\"` (# 우선) · 함정은 한글 라벨도, 모르는 코드는 경고", () => {
    const q = parseQuestionDoc('### 1.\n질문\n- [x] a\n- [ ] b\n- [ ] c\n- [ ] d\n> 메타: 태그 #가 #"나, 다" · 주제 "쉼표, 주제" · 함정 범위 확대·축소, reversal, 모름 · 힌트 한 줄\n').questions[0];
    expect(q.tags).toEqual(["가", "나, 다"]);
    expect(q.topic).toBe("쉼표, 주제");
    // `·` 는 항목 구분자라 라벨 "범위 확대·축소" 는 나뉜다 → 코드를 쓰는 것이 안전 (출력기는 코드로 쓴다)
    expect(q.trapTypes).toContain("reversal");
    expect(q.hint).toBe("한 줄");
    expect(q.given?.sort()).toEqual(["hint", "tags", "topic", "trapTypes"]);
    expect(q.warnings.join("\n")).toMatch(/함정 유형 "모름"/);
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

  it("looksLikeQuestionDoc: 블록 밖 줄 머리 체크박스만 센다", () => {
    expect(looksLikeQuestionDoc("질문\n- [ ] a")).toBe(true);
    expect(looksLikeQuestionDoc(`${FENCE}\n- [ ] a\n${FENCE}`)).toBe(false);
    expect(looksLikeQuestionDoc("  - [ ] 들여쓴 것")).toBe(false);
    expect(looksLikeQuestionDoc("1. 질문\n1) 가\n2) 나")).toBe(false);
  });
});

describe("반입 자동 감지 (parseRules)", () => {
  it("체크박스 선지 목록이 있으면 QuestionDoc, 아니면 기존 시험지 텍스트·JSON", () => {
    expect(parseRules(SPEC_EXAMPLE).format).toBe("markdown");
    expect(parseRules("1. 질문은?\n1) 가\n2) 나\n3) 다\n4) 라\n정답: 2").format).toBe("text");
    expect(parseRules('[{"prompt":"p","choices":["a","b","c","d"],"correct":1}]').format).toBe("json");
  });
});

// ---- 왕복 불변식 R1 ----

const norm = (s: string | null) => (s === null ? null : s.split("\n").map((l) => l.trimEnd()).join("\n").trim() || null);
const view = (q: QuestionDocItem | ParsedQuestion) => ({
  no: q.no,
  unitPath: q.unitPath?.length ? q.unitPath : null,
  prompt: norm(q.prompt),
  choices: q.choices.map((c) => ({ text: norm(c.text), explanation: norm(c.explanation) })),
  correct: q.correct,
  explanation: norm(q.explanation),
  difficulty: q.difficulty,
  tags: q.tags,
  needsReview: q.needsReview ?? false,
  format: q.format ?? "markdown",
  topic: norm(q.topic ?? null),
  hint: norm(q.hint ?? null),
  trapTypes: q.trapTypes ?? [],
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
  ["정답 없음", [item({ correct: null })]],
  ["해설 없음, 선지 해설만", [item({ choices: [1, 2, 3, 4].map((n) => ({ text: `선지 ${n}`, explanation: n % 2 ? `${n}번 해설\n\n둘째 문단` : null })) })]],
  ["메타 전부", [item({ difficulty: "very_hard", tags: ["정규화", "조인"], needsReview: true, format: "plain", topic: "제2정규형", trapTypes: ["scope_change", "reversal"], hint: "부분 함수 종속을 떠올려라" })]],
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
];

describe("왕복 불변식 R1 (toQuestionDoc → parseQuestionDoc)", () => {
  it.each(CASES)("R1 %s", (_name, items) => {
    const { doc, r } = roundTrip(items);
    expect(r.questions.map(view), doc).toEqual(items.map(view));
    expect(r.subject).toBe("과목");
  });

  it("R1 무작위 문항 200개 (고정 씨앗)", () => {
    let seed = 20261129;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
    const FRAGS = ["평문", "**굵게**", TABLE, CODE_WITH_MARKERS, MATH, "### 제목 같은 줄", "- [ ] 목록 같은 줄", "1) 번호 줄", "> 메타: 메타 같은 줄", "> 인용", "여러\n줄", "$200 은 글자", "`- [ ] 인라인`", "~~~\n## 가짜\n~~~"];
    const text = (n: number) => Array.from({ length: n }, () => pick(FRAGS)).join(pick(["\n", "\n\n"]));
    const items: QuestionDocItem[] = Array.from({ length: 200 }, (_, i) => {
      const k = pick([4, 4, 5]);
      return {
        no: pick([i + 1, null]),
        unitPath: pick([null, ["단원 가"], ["단원 가", "소단원 나"], ["Part 3"]]),
        prompt: text(1 + Math.floor(rnd() * 3)),
        choices: Array.from({ length: k }, () => ({ text: text(1 + Math.floor(rnd() * 2)), explanation: pick([null, null, text(1)]) })),
        correct: pick([null, ...Array.from({ length: k }, (_, j) => j + 1)]),
        explanation: pick([null, text(1 + Math.floor(rnd() * 2))]),
        difficulty: pick([null, "easy", "medium", "hard", "very_hard"] as const),
        tags: pick([[], ["가"], ["가", "나 다"], ["a, b", "#x"]]),
        topic: pick([null, "주제", "쉼표, 있는 주제"]),
        hint: pick([null, "한 줄 힌트", text(2)]),
        trapTypes: pick([[], ["scope_change"], ["partial_truth", "reversal"]]),
        needsReview: pick([false, true]),
        format: pick(["markdown", "plain"] as const),
      };
    });
    const { doc, r } = roundTrip(items, null);
    expect(r.questions).toHaveLength(200);
    const got = r.questions.map(view);
    const want = items.map(view);
    for (let i = 0; i < want.length; i++) expect(got[i], `#${i + 1}\n${doc.slice(0, 2000)}`).toEqual(want[i]);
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
