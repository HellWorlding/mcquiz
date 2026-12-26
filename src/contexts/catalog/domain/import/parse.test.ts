import { describe, expect, it } from "vitest";
import { mergeAnswerKey, parseQuestionText, unitNoFromFilename } from "./parse-text";
import { parseJsonQuestions } from "./parse-json";
import { validateQuestion } from "../question";

describe("복기 메모 형식", () => {
  it("'1 선지' 스타일, 정답 없음", () => {
    const r = parseQuestionText(`
1. 문서관리 업무의 범위가 아닌 것은?
1 기안
2 공람
3 발송함
4 과제카드

2. 다음 중 옳은 것은?
1 가
2 나
3 다
4 라
정답: 3
`);
    expect(r.questions).toHaveLength(2);
    expect(r.questions[0].prompt).toBe("문서관리 업무의 범위가 아닌 것은?");
    expect(r.questions[0].choices.map((c) => c.text)).toEqual(["기안", "공람", "발송함", "과제카드"]);
    expect(r.questions[0].correct).toEqual([]);
    expect(r.questions[0].warnings[0]).toContain("정답이 없습니다");
    expect(r.questions[1].correct).toEqual([3]);
  });

  it("원문자 ①②③④ 와 (1) 스타일, 5지선다", () => {
    const r = parseQuestionText(`
1. 다음 중 틀린 것은? [26강]
① 하나
② 둘
③ 셋
④ 넷
⑤ 다섯
2. 두 번째 문제는?
(1) a
(2) b
(3) c
(4) d
`);
    expect(r.questions).toHaveLength(2);
    expect(r.questions[0].choices).toHaveLength(5);
    expect(r.questions[0].unitHint).toBe(26);
    expect(r.questions[0].prompt).toBe("다음 중 틀린 것은?");
    expect(r.questions[1].choices.map((c) => c.text)).toEqual(["a", "b", "c", "d"]);
  });

  it("줄바꿈이 깨져 한 줄에 붙은 경우", () => {
    const r = parseQuestionText(
      `1. 첫 문제는? ① 가 ② 나 ③ 다 ④ 라 2. 둘째 문제는? 1) 에 2) 비 3) 씨 4) 디 3. 셋째는? (1) x (2) y (3) z (4) w`,
    );
    expect(r.questions).toHaveLength(3);
    expect(r.questions[0].choices.map((c) => c.text)).toEqual(["가", "나", "다", "라"]);
    expect(r.questions[1].choices.map((c) => c.text)).toEqual(["에", "비", "씨", "디"]);
    expect(r.questions[2].prompt).toBe("셋째는?");
    expect(r.questions[2].choices.map((c) => c.text)).toEqual(["x", "y", "z", "w"]);
  });

  it("단원 머리글 [9강] 이 이후 문항에 적용된다", () => {
    const r = parseQuestionText(`
[1강] 기초
1. 가?
1) a
2) b
3) c
4) d
[9강] 심화
2. 나?
1) a
2) b
3) c
4) d
`);
    expect(r.questions.map((q) => q.unitHint)).toEqual([1, 9]);
  });

  it("선지 본문이 여러 줄로 이어진다", () => {
    const r = parseQuestionText(`
1. 질문?
1) 첫 줄
   이어지는 둘째 줄
2) 둘
3) 셋
4) 넷
`);
    expect(r.questions[0].choices[0].text).toBe("첫 줄 이어지는 둘째 줄");
  });

  it("같은 파일 안에 정답·해설이 들어 있는 경우", () => {
    const r = parseQuestionText(`
1. 질문?
1) 가
2) 나
3) 다
4) 라
정답: 2번
해설: 나가 맞다

2. 둘째?
1) a
2) b
3) c
4) d
정답 ④
`);
    expect(r.questions[0].correct).toEqual([2]);
    expect(r.questions[0].explanation).toBe("나가 맞다");
    expect(r.questions[1].correct).toEqual([4]);
  });
});

describe("문제지 + 정답지", () => {
  it("별도 정답지의 정답과 선지별 해설을 병합한다", () => {
    const q = parseQuestionText(`
1. 질문?
1) 가
2) 나
3) 다
4) 라
2. 둘째?
1) a
2) b
3) c
4) d
`);
    const m = mergeAnswerKey(
      q.questions,
      `
1. 정답: 4번
  1) 옳음. 가 설명
  2) 옳음. 나 설명
  3) 옳음.
  4) 틀림. 라 설명
2. 정답: 1번
  해설: b 가 아니라 a
`,
    );
    expect(m.merged).toBe(2);
    expect(q.questions[0].correct).toEqual([4]);
    expect(q.questions[0].choices[3].explanation).toBe("틀림. 라 설명");
    expect(q.questions[0].choices[0].explanation).toBe("옳음. 가 설명");
    expect(q.questions[1].correct).toEqual([1]);
    expect(q.questions[1].explanation).toBe("b 가 아니라 a");
  });

  it("정답만 나열된 정답지 (1. ④)", () => {
    const q = parseQuestionText(`1. 질문?\n1) 가\n2) 나\n3) 다\n4) 라\n2. 둘째?\n1) a\n2) b\n3) c\n4) d`);
    const m = mergeAnswerKey(q.questions, `1. ④\n2. 1`);
    expect(m.merged).toBe(2);
    expect(q.questions.map((x) => x.correct)).toEqual([[4], [1]]);
  });
});

describe("정답 목록 (format-multi-answer §C)", () => {
  const SHEET = `1. 질문?\n1) 가\n2) 나\n3) 다\n4) 라\n5) 마\n`;
  const one = (answer: string) => parseQuestionText(`${SHEET}${answer}\n`).questions[0];
  it("같은 파일의 정답 줄: 쉼표·공백·원문자·영문(A~J)으로 여러 정답, 뒤 글은 해설", () => {
    for (const a of ["정답: 1, 3", "정답: 1,3", "정답: 1、3", "정답 ①③", "정답: ①, ③번", "정답: A, C", "Answer: AC"]) expect(one(a).correct, a).toEqual([1, 3]);
    expect(one("정답: 2, 4 해설: 둘 다 맞다")).toMatchObject({ correct: [2, 4], explanation: "둘 다 맞다" });
    expect(one("정답: 4 12월에 바뀌었다")).toMatchObject({ correct: [4], explanation: "12월에 바뀌었다" });
    expect(one("Answer A or B").correct).toEqual([]);
  });
  it("구분자 없는 여러 자리 숫자(`13`)는 추측하지 않고 오류 — 정답 없음 + 경고", () => {
    const q = one("정답: 13");
    expect(q.correct).toEqual([]);
    expect(q.warnings[0]).toMatch(/^정답 표기 "13": 구분자 없는 숫자/);
  });
  it("정답지: `12. 1,3` · `12 - 1,3` · `12. BD`, 오류는 정답지 경고로", () => {
    const q = parseQuestionText(`${SHEET}2. 둘째?\n1) a\n2) b\n3) c\n4) d\n3. 셋째?\n1) x\n2) y\n3) z\n4) w\n4. 넷째?\n1) p\n2) q\n3) r\n`);
    const m = mergeAnswerKey(q.questions, "1. 1,3\n2 - 2, 4\n  2) 맞다\n3. BD\n4. 정답: 13");
    expect(m.merged).toBe(3);
    expect(q.questions.map((x) => x.correct)).toEqual([[1, 3], [2, 4], [2, 4], []]);
    expect(q.questions[1].choices[1].explanation).toBe("맞다");
    expect(m.warnings).toEqual([expect.stringMatching(/^정답지의 4번: 정답 표기 "13"/)]);
  });
  it("정답지 번호가 대상 문항의 선지 수를 넘으면 붙이지 않고 경고한다", () => {
    const q = parseQuestionText(`1. 질문?\n1) 가\n2) 나\n3) 다\n4) 라\n`);
    const m = mergeAnswerKey(q.questions, "1. 정답: 2, 5");
    expect(m.merged).toBe(0);
    expect(q.questions[0].correct).toEqual([]);
    expect(m.warnings).toEqual(["정답지의 1번: 정답 번호 5 가 선지 4개를 벗어나 붙이지 않았습니다."]);
  });
  it("리뷰 B1: 공백·원문자 목록 뒤에 글이 있어도 목록을 끝까지 읽고 뒤 글은 해설", () => {
    expect(one("정답 ①③ 해설: 하나 셋")).toMatchObject({ correct: [1, 3], explanation: "하나 셋" });
    expect(one("정답: 1, 3 해설 생략")).toMatchObject({ correct: [1, 3], explanation: "해설 생략" });
    const two = one("정답 ① ③ (2개)");
    expect(two.correct).toEqual([1, 3]);
    expect(two.explanation).toBe("(2개)");
    expect(two.choices.map((c) => c.explanation)).toEqual([null, null, null, null, null]);
    const q = parseQuestionText(SHEET).questions;
    mergeAnswerKey(q, "1. 정답 ①③ 해설: 하나와 셋");
    expect(q[0]).toMatchObject({ correct: [1, 3], explanation: "하나와 셋" });
  });
  it("팀장 결정(N1): 공백·`/`·`·` 로 이은 아라비아 숫자는 목록이 아니다 — base 처럼 첫 번호 하나 + 나머지는 해설", () => {
    expect(one("정답: 3 2번은 오답")).toMatchObject({ correct: [3], explanation: "2번은 오답", warnings: [] });
    expect(one("정답: 4 1번과 헷갈림")).toMatchObject({ correct: [4], explanation: "1번과 헷갈림", warnings: [] });
    expect(one("정답 1 3")).toMatchObject({ correct: [1], explanation: "3" });
    expect(one("정답: 2 3")).toMatchObject({ correct: [2], explanation: "3" });
    expect(one("정답: 1/2 이다").correct).toEqual([1]);
    expect(one("정답: 1·3").correct).toEqual([1]);
  });
  it("리뷰 M1: 이어 읽을 번호에 `번`·조사가 바로 붙으면(`2번은` · `②은` · `(2)은`) 목록에서 빼고 그 뒤는 해설 — base 처럼 단일 정답", () => {
    for (const a of ["정답: 3, 2번은 오답", "정답: 3,(2) 은 오답", "정답: 3,②번 오답", "정답 ③ ②번은 함정", "정답 ③ ②은 오답", "정답: ③, ②번은 함정", "정답:(3) ②은 오답", "정답 [3] (2)은 오답"])
      expect(one(a).correct, a).toEqual([3]);
    expect(one("정답: 3, 2번은 오답")).toMatchObject({ explanation: "2번은 오답", warnings: [] });
    const q = parseQuestionText(SHEET).questions;
    mergeAnswerKey(q, "1. 정답 (3) ②번은 오답");
    expect(q[0].correct).toEqual([3]);
    mergeAnswerKey(q, "1. 정답 [3] (2)은 오답");
    expect(q[0].correct).toEqual([3]);
    // `번` 뒤에 글이 더 있으면 참조로 보고 뺀다 · 줄 끝의 `번`, 공백 뒤 해설은 그대로 목록
    expect(one("정답: 1, 3번 맞음").correct).toEqual([1]);
    for (const a of ["정답: ①, ③번", "정답 ①③ 해설: 둘", "정답: 1, 3 맞음"]) expect(one(a).correct, a).toEqual([1, 3]);
  });
  it("리뷰 r2 I1: 쉼표 목록이 해설 앞에서 끊기면 정답은 그대로(앞 번호) + 경고 + 검토 필요", () => {
    const warn = /^정답 표기: 정답 \d 뒤의 번호는 해설로 보았습니다/;
    for (const [a, want] of [["정답: ②번, ④번 해설: x", [2]], ["정답: (1), (3) 해설: 둘", [1]], ["정답: 2번, 4번 해설: x", [2]], ["정답: 1, 3번 맞음", [1]], ["정답: 3, 2) 해설: x", [3]]] as const) {
      const q = one(a);
      expect(q.correct, a).toEqual(want);
      expect(q.warnings.some((w) => warn.test(w)), a).toBe(true);
      expect(q.needsReview, a).toBe(true);
    }
    const q = parseQuestionText(SHEET).questions;
    const m = mergeAnswerKey(q, "1. 정답: ②번, ④번 해설: x");
    expect([q[0].correct, q[0].needsReview]).toEqual([[2], true]);
    expect(m.warnings).toEqual([expect.stringMatching(/^정답지의 1번: 정답 표기: 정답 2 뒤의 번호는 해설로 보았습니다/)]);
    // 한글이 바로 붙은 참조·문장 끝 마침표·보통 목록에는 경고가 없다
    expect(one("정답: 3, 2번은 오답").warnings).toEqual([]);
    expect(one("정답: 1, 3. 해설은 생략")).toMatchObject({ correct: [1, 3], warnings: [] });
    expect(one("정답: 1, 3 해설: x").needsReview).toBeUndefined();
  });
  it("리뷰 r3 I1: 쉼표 목록 끝 번호에 `번이`·`번입니다` 가 붙으면 앞 번호를 정답으로 두고 경고 + 검토 필요", () => {
    const warn = /^정답 표기: 정답 \d 뒤의 번호는 해설로 보았습니다/;
    for (const [a, want] of [["정답: 1, 3번입니다", [1]], ["정답 ②, ④번이 맞다", [2]], ["정답: 2, 4번이 정답", [2]], ["정답: ①, ③번이다.", [1]]] as const) {
      const q = one(a);
      expect(q.correct, a).toEqual(want);
      expect(q.warnings.some((w) => warn.test(w)), a).toBe(true);
      expect(q.needsReview, a).toBe(true);
    }
    const q = parseQuestionText(SHEET).questions;
    mergeAnswerKey(q, "1. 정답 ②, ④번이 맞다");
    expect([q[0].correct, q[0].needsReview]).toEqual([[2], true]);
  });
  it("Codex P2: `번` 을 붙인 원문자·[n] 을 공백으로 이으면(`①번 ③번` · `[1]번 [3]번`) 목록, 뒤에 글이 있으면 경고 + 검토 필요 — 조용히 첫 번호만 남지 않는다", () => {
    for (const a of ["정답: ①번 ③번", "정답: [1]번 [3]번"]) expect(one(a).correct, a).toEqual([1, 3]);
    const q = parseQuestionText(SHEET).questions;
    mergeAnswerKey(q, "1. 정답: ①번 ③번");
    expect(q[0].correct).toEqual([1, 3]);
    for (const a of ["정답: ①번 ③번 해설: 둘", "정답: [1]번 [3]번 해설: 둘"]) {
      const t = one(a);
      expect([t.correct, t.needsReview], a).toEqual([[1], true]);
      expect(t.warnings.some((w) => /^정답 표기: 정답 1 뒤의 번호는 해설로 보았습니다/.test(w)), a).toBe(true);
    }
  });
  it("리뷰 r2 m1: 쉼표 뒤 번호에 `)`·`.` 와 한글이 붙으면 참조로 보고 뺀다 — base 처럼 단일 정답, 경고 없음", () => {
    for (const a of ["정답: 3, 2)은 오답", "정답: 3,2.번 오답", "정답: 3, 2)번은 오답"]) {
      const q = one(a);
      expect([q.correct, q.warnings], a).toEqual([[3], []]);
    }
  });
  it("리뷰 B1: 접속어로 이은 목록(`①과 ③` · `1 및 3` · `1;3`)은 추측하지 않고 경고 + 정답 없음", () => {
    for (const a of ["정답: ①과 ③", "정답: 1 및 3", "정답: 1;3"]) {
      const q = one(a);
      expect(q.correct, a).toEqual([]);
      expect(q.warnings[0], a).toMatch(/^정답 표기 ".*": 정답 목록으로 읽지 못했습니다/);
    }
  });
  it("리뷰 I1: `정답: 13` 뒤의 선지 해설 줄은 그 문항의 해설로 남고 다음 문항이 깨지지 않는다", () => {
    const r = parseQuestionText(`${SHEET}정답: 13
1) 해설a
2) 해설b
2. 다음?
1) a
2) b
3) c
4) d
`);
    expect(r.questions.map((x) => [x.no, x.prompt, x.correct])).toEqual([[1, "질문?", []], [2, "다음?", []]]);
    expect(r.questions[0].choices.slice(0, 2).map((c) => c.explanation)).toEqual(["해설a", "해설b"]);
    expect(r.questions[1].choices.map((c) => c.text)).toEqual(["a", "b", "c", "d"]);
  });
  it("리뷰 I2: 한 줄에 붙은 정답지(`1. ①③ 2. ②④` · `1. 정답 ① 2. 정답 ③`)를 문항마다 나눠 읽는다", () => {
    const q = parseQuestionText(`${SHEET}2. 둘째?\n1) a\n2) b\n3) c\n4) d\n`).questions;
    expect(mergeAnswerKey(q, "1. ①③ 2. ②④").merged).toBe(2);
    expect(q.map((x) => x.correct)).toEqual([[1, 3], [2, 4]]);
    expect(mergeAnswerKey(q, "1. 정답 ① 2. 정답 ③").merged).toBe(2);
    expect([q[0].correct, q[1].correct, q[0].explanation]).toEqual([[1], [3], null]);
  });
  it("리뷰 I3: 영문 정답 뒤 글 — 쉼표로 이었으면 읽고, 아니면 경고 + 정답 없음, 어느 쪽도 선지 본문에 붙지 않는다", () => {
    expect(one("정답: B, D 해설: 둘")).toMatchObject({ correct: [2, 4], explanation: "둘" });
    expect(one("Answer: B,D (two)")).toMatchObject({ correct: [2, 4], explanation: "(two)" });
    const q = one("Answer A or B");
    expect([q.correct, q.choices[4].text]).toEqual([[], "마"]);
    expect(q.warnings[0]).toMatch(/^정답 표기 "A or B"/);
    expect(one("Answer the question below").correct).toEqual([]); // 번호처럼 시작하지 않으면 정답 줄이 아니다
  });
  it("리뷰 I4: 같은 파일(복기 메모)의 번호 줄 정답은 앞 줄과 상관없이 예전처럼 한 자리 하나만, `n - k` 줄은 정답지에서만", () => {
    const tail = (lines: string) => parseQuestionText(`${SHEET}2. 둘째?\n1) a\n2) b\n3) c\n4) d\n${lines}`).questions.map((x) => [x.no, x.correct]);
    expect(tail("1. 3\n2. 4\n")).toEqual([[1, [3]], [2, [4]]]);
    expect(tail("정답: 2\n3 - 1\n").filter(([no]) => no === 3)).toEqual([]);
    expect(tail("1. 3\n2. 1, 3\n").find(([no]) => no === 2)![1]).toEqual([]);
  });
  it("리뷰 사소: `4, 12월` 은 4 + 해설, 알파벳 순이 아닌 붙인 영문(`BAD`)·같은 번호 반복은 경고", () => {
    expect(one("정답: 4, 12월에 바뀌었다")).toMatchObject({ correct: [4], explanation: "12월에 바뀌었다" });
    expect(one("Answer: BAD")).toMatchObject({ correct: [], warnings: [expect.stringMatching(/^정답 표기 "BAD"/), expect.anything()] });
    const dup = one("정답: 1,3,3");
    expect([dup.correct, dup.warnings[0]]).toEqual([[1, 3], "정답 표기: 같은 번호가 여러 번 있어 한 번으로 읽었습니다 (1, 3, 3)."]);
  });
  it("리뷰 사소: 정답지가 읽지 못한 표기면 같은 파일에서 읽은 옛 정답을 지운다", () => {
    const q = parseQuestionText(`${SHEET}정답: 2\n`).questions;
    mergeAnswerKey(q, "1. 정답: 13");
    expect(q[0].correct).toEqual([]);
  });
  it("문제지 모드의 번호 줄은 예전처럼 한 자리 하나만 정답으로 (`1. 10` 은 선지)", () => {
    const r = parseQuestionText("1. 다음 중 가장 큰 수는?\n1. 10\n2. 20\n3. 30\n4. 40\n");
    expect(r.questions[0].choices.map((c) => c.text)).toEqual(["10", "20", "30", "40"]);
  });
});

describe("JSON", () => {
  it("seed_questions.json 형식", () => {
    const r = parseJsonQuestions(
      JSON.stringify([
        {
          prompt: "질문?",
          choice_count: 4,
          correct_choice: 2,
          explanation: "전체 해설",
          lecture_no: 26,
          topic: "직권면직",
          difficulty: "very_hard",
          points: 2,
          trap_types: ["concept_swap"],
          source_quote: "근거 문장",
          choices: [
            { ord: 1, text: "가", explanation: null },
            { ord: 2, text: "나", explanation: "정답" },
            { ord: 3, text: "다" },
            { ord: 4, text: "라" },
          ],
        },
      ]),
    );
    expect(r.format).toBe("json");
    expect(r.questions[0].correct).toEqual([2]);
    expect(r.questions[0].unitHint).toBe(26);
    expect(r.questions[0].choices[1].explanation).toBe("정답");
    expect(r.questions[0].explanation).toBe("전체 해설");
    expect(r.questions[0].topic).toBe("직권면직");
    expect(r.questions[0].difficulty).toBe("very_hard");
    expect(r.questions[0].points).toBe(2);
    expect(r.questions[0].trapTypes).toEqual(["concept_swap"]);
    expect(r.questions[0].sourceQuote).toBe("근거 문장");
  });
});

describe("JSON: 복수 정답 (format-multi-answer §B)", () => {
  const read = (extra: object, n = 5) => parseJsonQuestions(JSON.stringify([{ prompt: "모두 고르시오", choices: Array.from({ length: n }, (_, i) => `선지${i + 1}`), ...extra }])).questions[0];
  it("correct_choices 목록 · 단일 correct_choice(MA21) · 선지 2~10개를 채우거나 자르지 않는다", () => {
    expect(read({ correct_choices: [1, 3] })).toMatchObject({ correct: [1, 3], warnings: [] });
    expect(read({ correct_choice: 2 }).correct).toEqual([2]);
    expect(read({ correct_choices: [2] }).correct).toEqual([2]);
    expect(read({ correct_choices: [10, 2] }, 10)).toMatchObject({ correct: [10, 2], warnings: [] });
    expect(read({ correct_choice: 1 }, 2).choices).toHaveLength(2);
    expect(read({ correct_choices: [1, 6] }).correct).toEqual([]); // 범위 밖은 예전처럼 경고 + 정답 없음
  });
  it("단일 필드와 함께 쓰면 오류, answer_count 는 대조값 — 다르면 검증에서 그 문항 거부", () => {
    const both = read({ correct_choice: 1, correct_choices: [1, 3] });
    expect(both.errors).toEqual(["correct_choices 와 correct_choice 를 함께 쓸 수 없음 (하나만)"]);
    expect(validateQuestion(both).ok).toBe(false);
    const counted = read({ correct_choices: [1, 3], answer_count: 3 });
    expect(counted.answerCount).toBe(3);
    const v = validateQuestion(counted);
    expect(v.ok ? [] : v.reasons).toEqual(["정답수 3 와 정답 표시 2개가 다름"]);
    expect(validateQuestion(read({ correct_choices: [1, 3], answer_count: 2 })).ok).toBe(true);
  });
});

describe("JSON: needs_review (M6)", () => {
  it("needs_review 를 읽어 넘기고, 없으면 비워 둔다 (정답 없음 규칙은 저장 때 needsReviewOf)", () => {
    const four = ["가", "나", "다", "라"];
    const r = parseJsonQuestions(
      JSON.stringify([
        { prompt: "검토 필요 표시", correct_choice: 1, choices: four, needs_review: true },
        { prompt: "명시적 false", correct_choice: 2, choices: four, needs_review: false },
        { prompt: "필드 없음", correct_choice: 3, choices: four },
        { prompt: "null", correct_choice: 3, choices: four, needs_review: null },
      ]),
    );
    expect(r.format).toBe("json");
    expect(r.questions.map((q) => q.needsReview)).toEqual([true, false, undefined, undefined]);
  });
  it("needs_review 가 불리언이 아니면 무시하고 경고 (파일은 그대로 읽는다)", () => {
    const r = parseJsonQuestions(JSON.stringify([{ prompt: "q", correct_choice: 1, choices: ["a", "b", "c", "d"], needs_review: "yes" }]));
    expect(r.questions).toHaveLength(1);
    expect(r.questions[0].needsReview).toBeUndefined();
    expect(r.questions[0].warnings.join(" ")).toContain("needs_review");
  });
});

describe("JSON: format (C8 본문 형식)", () => {
  const four = ["가", "나", "다", "라"];
  it("markdown / plain 을 읽고, 없거나 null·빈 값이면 비워 둔다 (새 문항은 DB 기본 markdown, 덮어쓰기는 기존 값 유지)", () => {
    const r = parseJsonQuestions(
      JSON.stringify([
        { prompt: "a", correct_choice: 1, choices: four, format: "markdown" },
        { prompt: "b", correct_choice: 1, choices: four, format: " Plain " },
        { prompt: "c", correct_choice: 1, choices: four },
        { prompt: "d", correct_choice: 1, choices: four, format: null },
        { prompt: "e", correct_choice: 1, choices: four, format: "" },
      ]),
    );
    expect(r.questions.map((q) => q.format)).toEqual(["markdown", "plain", undefined, undefined, undefined]);
    expect(r.questions.every((q) => q.warnings.length === 0)).toBe(true);
  });
  it("모르는 format 은 무시하고 경고 (파일은 그대로 읽는다)", () => {
    const r = parseJsonQuestions(JSON.stringify([{ prompt: "q", correct_choice: 1, choices: four, format: "html" }, { prompt: "q2", correct_choice: 1, choices: four, format: 3 }]));
    expect(r.questions).toHaveLength(2);
    expect(r.questions.map((q) => q.format)).toEqual([undefined, undefined]);
    expect(r.questions[0].warnings.join(" ")).toContain("format");
    expect(r.questions[1].warnings.join(" ")).toContain("format");
  });
  it("v2 파일의 format: \"mcquiz-questions\" 은 파일 표지이지 본문 형식이 아니다", () => {
    const r = parseJsonQuestions(JSON.stringify({ format: "mcquiz-questions", version: 2, questions: [{ prompt: "q", correct_choice: 1, choices: four }] }));
    expect(r.questions[0].format).toBeUndefined();
    expect(r.questions[0].warnings).toEqual([]);
  });
});

describe("JSON: 주제·단원 경로·Claude 퀴즈 형식", () => {
  it("subject / unit_path 를 문항에 싣는다 (파일 수준 + 문항 수준)", () => {
    const r = parseJsonQuestions(
      JSON.stringify({
        subject: "토익",
        unit_path: ["콜로케이션", "파트1"],
        questions: [
          { prompt: "q1", correct_choice: 1, choices: ["a", "b", "c", "d"] },
          { prompt: "q2", correct_choice: 2, choices: ["a", "b", "c", "d"], unit_path: ["콜로케이션", "파트2"] },
        ],
      }),
    );
    expect(r.questions[0].subjectName).toBe("토익");
    expect(r.questions[0].unitPath).toEqual(["콜로케이션", "파트1"]);
    expect(r.questions[1].unitPath).toEqual(["콜로케이션", "파트2"]);
    expect(r.questions[0].choices[0].explanation).toBeNull(); // 선지 해설 없어도 됨
  });

  it("Claude 퀴즈 형식 {title, questions:[{options, correct_option_id}]}", () => {
    const r = parseJsonQuestions(
      JSON.stringify({
        title: "콜로케이션 파트1",
        questions: [
          {
            prompt: "make a ___",
            options: [
              { id: "a", text: "decision" },
              { id: "b", text: "homework" },
              { id: "c", text: "photo" },
              { id: "d", text: "exercise" },
            ],
            correct_option_id: "a",
            explanation: "make a decision",
            hint: null,
          },
        ],
      }),
    );
    expect(r.title).toBe("콜로케이션 파트1");
    expect(r.questions[0].choices.map((c) => c.text)).toEqual(["decision", "homework", "photo", "exercise"]);
    expect(r.questions[0].correct).toEqual([1]);
    expect(r.questions[0].explanation).toBe("make a decision");
  });
});

describe("단원 제목/파일명에서 번호·경로", () => {
  it("세트N / 파트N / Set N 을 번호로 읽는다", async () => {
    const { unitNoFromTitle, targetFromFilename } = await import("./targets");
    expect(unitNoFromTitle("세트07")).toBe(7);
    expect(unitNoFromTitle("Set 12")).toBe(12);
    expect(unitNoFromTitle("파트30")).toBe(30);
    expect(unitNoFromTitle("콜로케이션")).toBeNull();
    expect(targetFromFilename("toeic_vocab_set5.json")).toEqual({ subject: "TOEIC(English) - Vocabulary", unitPath: ["Set 5"] });
    expect(targetFromFilename("toeic_collocation_part3.json")).toEqual({ subject: "TOEIC(English) - Collocation", unitPath: ["Part 3"] });
  });

  it("예전 한글 이름은 영어 이름으로 정규화한다", async () => {
    const { normalizeUnitTitle, normalizeSubjectName } = await import("./targets");
    expect(normalizeSubjectName("토익")).toBe("TOEIC");
    expect(normalizeSubjectName("예시 과목")).toBe("예시 과목");
    expect(normalizeUnitTitle("콜로케이션")).toBe("Collocation");
    expect(normalizeUnitTitle("어휘")).toBe("Vocabulary");
    expect(normalizeUnitTitle("파트3")).toBe("Part 3");
    expect(normalizeUnitTitle("세트07")).toBe("Set 7");
    expect(normalizeUnitTitle("Unit 3")).toBe("Unit 3");
    expect(normalizeUnitTitle("기초")).toBe("기초");
  });

  it("묶음 주제(TOEIC/English)는 과정별 주제로 나눈다", async () => {
    const { normalizeTarget } = await import("./targets");
    expect(normalizeTarget("토익", ["콜로케이션", "파트3"])).toEqual({ subject: "TOEIC(English) - Collocation", unitPath: ["Part 3"] });
    expect(normalizeTarget("TOEIC", ["Vocabulary", "Set 7"])).toEqual({ subject: "TOEIC(English) - Vocabulary", unitPath: ["Set 7"] });
    expect(normalizeTarget("English", ["Listening & Speaking 2", "Unit 3"])).toEqual({ subject: "English - Listening and Speaking 2", unitPath: ["Unit 3"] });
    expect(normalizeTarget("English", ["Grammar in Use Intermediate", "Passive", "Unit 42: Passive 1"])).toEqual({
      subject: "English - Grammar in Use",
      unitPath: ["Passive", "Unit 42: Passive 1"],
    });
    expect(normalizeTarget("TOEIC(English) - Collocation", ["Part 3"])).toEqual({ subject: "TOEIC(English) - Collocation", unitPath: ["Part 3"] });
    expect(normalizeTarget("예시 과목", null)).toEqual({ subject: "예시 과목", unitPath: null });
  });
});

describe("파일명 단원 추출", () => {
  it("N강 / part / day", () => {
    expect(unitNoFromFilename("과목_26강.txt")).toBe(26);
    expect(unitNoFromFilename("part5.txt")).toBe(5);
    expect(unitNoFromFilename("Day 12.md")).toBe(12);
    expect(unitNoFromFilename("notes.txt")).toBeNull();
  });
  it("연도는 번호가 아니다", () => {
    expect(unitNoFromFilename("2022 개정 교육과정.txt")).toBeNull();
    expect(unitNoFromFilename("2024학년도_기출.txt")).toBeNull();
    expect(unitNoFromFilename("22년 기출.txt")).toBeNull();
    expect(unitNoFromFilename("2022 과학.txt")).toBeNull();
    expect(unitNoFromFilename("2024 회의.txt")).toBeNull();
    expect(unitNoFromFilename("2022 개정_3강.txt")).toBe(3);
    // 연도가 있는 이름은 표지(강·part…) 없는 숫자로 짐작하지 않는다: 남은 숫자는 월·학기·판이기 쉽다
    expect(unitNoFromFilename("2024 기출 7.txt")).toBeNull();
    expect(unitNoFromFilename("2024년 6월 모의평가.pdf")).toBeNull();
    expect(unitNoFromFilename("2024학년도 6월 모평.txt")).toBeNull();
    expect(unitNoFromFilename("2024-06 기출.txt")).toBeNull();
    expect(unitNoFromFilename("2023 1학기 기말.txt")).toBeNull();
    expect(unitNoFromFilename("2022 개정 교육과정 해설 2판.md")).toBeNull();
    expect(unitNoFromFilename("2024 1강.txt")).toBe(1);
    expect(unitNoFromFilename("2022 개정 part 4.txt")).toBe(4);
  });
  it("표지 뒤 숫자는 개정·년이 따라와도 번호다", () => {
    expect(unitNoFromFilename("Part 2 개정 교육과정.txt")).toBe(2);
    expect(unitNoFromFilename("unit 12 년도별 정리.txt")).toBe(12);
    expect(unitNoFromFilename("1 개정 사항.txt")).toBe(1);
  });
});

describe("JSON: unit 문자열의 연도", () => {
  const one = (unit: string) =>
    parseJsonQuestions(JSON.stringify([{ prompt: "질문?", unit, correct_choice: 1, choices: ["가", "나", "다", "라"] }])).questions[0].unitHint;
  it("연도는 단원 번호로 읽지 않는다", () => {
    expect(one("2022 개정 교육과정")).toBeNull();
    expect(one("2024학년도 기출")).toBeNull();
    expect(one("15 개정 교육과정")).toBeNull();
    // 연도가 있으면 표지 없는 숫자(월)는 번호가 아니다
    expect(one("2024년 3월 모의고사")).toBeNull();
    expect(one("2024학년도 6월")).toBeNull();
  });
  it("진짜 번호는 읽는다", () => {
    expect(one("3강 기초")).toBe(3);
    expect(one("Unit 12")).toBe(12);
    expect(one("2022 개정 교육과정 4강")).toBe(4);
    expect(one("2024학년도 1회")).toBe(1);
    expect(one("Unit 3 개정")).toBe(3);
    expect(one("기초 문법 5")).toBe(5);
  });
});

describe("한 파일에 문제지 + 뒤쪽 정답·해설 블록", () => {
  it("AI 생성 프롬프트 출력 형식을 그대로 읽는다", () => {
    const r = parseQuestionText(`
[3강] 응용 계획

1. 응용 계획 수립 절차로 옳은 것은?
1) 가
2) 나
3) 다
4) 라

2. 다음 중 틀린 것은?
1) a
2) b
3) c
4) d
5) e

==================
정답 및 해설
==================

1. 정답: 2번
  1) 틀림. 가 이유
  2) 옳음. 나 이유
  3) 틀림. 다 이유
  4) 틀림. 라 이유

2. 정답: 5번
  5) 틀림. e 이유
  힌트: 조문을 떠올려 보세요
`);
    expect(r.questions).toHaveLength(2);
    expect(r.questions.map((q) => q.correct)).toEqual([[2], [5]]);
    expect(r.questions.map((q) => q.unitHint)).toEqual([3, 3]);
    expect(r.questions[0].choices[1].explanation).toBe("옳음. 나 이유");
    expect(r.questions[0].choices[0].explanation).toBe("틀림. 가 이유");
    expect(r.questions[1].choices).toHaveLength(5);
    expect(r.questions[1].choices[4].explanation).toBe("틀림. e 이유");
    expect(r.questions[1].hint).toBe("조문을 떠올려 보세요");
  });
});
