import { describe, expect, it } from "vitest";
import { parseQuestionDoc, toQuestionDoc } from "@/contexts/catalog";
import type { GeneratedItem } from "../domain/generated-item";
import { assembleVariant, passageBlock, type AssembleInput } from "./assemble";

const gen = (over: Partial<GeneratedItem> = {}): GeneratedItem => ({
  prompt: "다음 중 옳은 것은?",
  choices: [{ text: "가", explanation: "가 해설" }, { text: "나", explanation: "나 해설" }, { text: "다" }, { text: "라", explanation: "라 해설" }],
  correctIndex: 1,
  explanation: "문항 해설",
  difficulty: 3,
  hint: "힌트",
  evidenceChunkIds: ["c1", "c2"],
  conceptKey: "k1",
  ...over,
});
const input = (item: GeneratedItem, source: Partial<AssembleInput["source"]> = {}): AssembleInput => ({
  source: { subjectName: "과목", parentQuestionId: "q-parent", unitPath: ["3장", "2절"], ...source },
  item,
  number: 7,
});

describe("assembleVariant", () => {
  it("조립 결과를 parseQuestionDoc 하면 문항 1개·오류 0 (AU10)", () => {
    const r = assembleVariant(input(gen()));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { parentQuestionId, evidenceChunkIds, conceptKey, ...doc } = r.data;
    expect(parentQuestionId).toBe("q-parent");
    expect(evidenceChunkIds).toEqual(["c1", "c2"]);
    expect(conceptKey).toBe("k1");
    const back = parseQuestionDoc(toQuestionDoc("과목", [doc]));
    expect(back.error).toBeUndefined();
    expect(back.warnings).toEqual([]);
    expect(back.questions).toHaveLength(1);
    const q = back.questions[0];
    expect(q.correct).toBe(2);
    expect(q.difficulty).toBe("hard");
    expect(q.unitPath).toEqual(["3장", "2절"]);
    expect(q.choices.length).toBe(4);
  });

  it("선지 해설은 선지 객체에 붙어 있고, 섞어도 함께 움직인다 (AU14)", () => {
    const r = assembleVariant(input(gen()));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.choices.map((c) => c.explanation)).toEqual(["가 해설", "나 해설", null, "라 해설"]);
    const shuffled = [...r.data.choices].reverse();
    const na = shuffled.find((c) => c.text === "나");
    expect(na?.explanation).toBe("나 해설");
    expect(shuffled.find((c) => c.text === "다")?.explanation).toBeNull();
  });

  it("지문형: 인용 블록·라벨·태그, 같은 지문은 바이트 동일 (AU12·AU13)", () => {
    const passage = "첫 줄\n\n둘째 줄\n### 제목처럼 보이는 줄";
    const a = assembleVariant(input(gen(), { passage }));
    const b = assembleVariant(input(gen({ prompt: "다른 질문" }), { passage }));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const block = passageBlock(passage);
    expect(block.ok && block.data.startsWith("> **[지문 A]**")).toBe(true);
    if (block.ok) {
      expect(a.data.prompt.startsWith(block.data + "\n\n")).toBe(true);
      expect(b.data.prompt.startsWith(block.data + "\n\n")).toBe(true);
      expect(block.data.split("\n").every((l) => l.startsWith(">"))).toBe(true);
    }
    expect(a.data.tags).toEqual(["지문A"]);
    const text = toQuestionDoc("과목", [a.data]);
    expect(text).toContain("#지문A");
    expect(parseQuestionDoc(text).questions[0].tags).toContain("지문A");
  });

  it("지문 라벨 지정·지문에 메타/힌트 줄이 있으면 거부", () => {
    const r = assembleVariant(input(gen(), { passage: "본문", passageLabel: "B" }));
    expect(r.ok && r.data.tags).toEqual(["지문B"]);
    expect(assembleVariant(input(gen(), { passage: "본문\n> 메타: 난이도 1" })).ok).toBe(false);
    expect(assembleVariant(input(gen(), { passage: "본문\n힌트: x" })).ok).toBe(false);
    expect(assembleVariant(input(gen(), { passage: "본문", passageLabel: "지문!" })).ok).toBe(false);
    expect(assembleVariant(input(gen(), { passage: "<b>x</b>" })).ok).toBe(false);
  });

  it.each([
    ["### 제목", "앞 문단\n### 제목\n뒤 문단"],
    ["- [ ] 항목", "앞 문단\n- [ ] 항목\n뒤 문단"],
    ["2) 보기", "앞 문단\n2) 보기\n뒤 문단"],
    ["> 메타: 줄", "앞 문단\n> 메타: 난이도 1\n뒤 문단"],
    ["구분선", "앞 문단\n\n---"],
  ])("까다로운 본문 줄도 왕복된다 (%s)", (_n, prompt) => {
    const r = assembleVariant(input(gen({ prompt })));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.prompt).toBe(prompt.trim());
  });

  it("선지 본문·해설에 구조 표시가 있어도 왕복된다 (아니면 err 로 거부)", () => {
    const item = gen({
      choices: [{ text: "- [ ] 가", explanation: "2) 해설\n### 제목" }, { text: "### 나" }, { text: "2) 다" }, { text: "라" }],
      explanation: "### 해설 제목\n- [x] 줄",
    });
    const r = assembleVariant(input(item));
    if (r.ok) expect(r.data.choices[0].text).toBe("- [ ] 가");
    else expect(r.error).toContain("왕복");
  });

  it("난이도 없음 → 2(medium), 범위 밖은 1~4 로 자른다", () => {
    const d = (x: unknown) => {
      const r = assembleVariant(input(gen({ difficulty: x as never })));
      return r.ok ? r.data.difficulty : r.error;
    };
    expect(d(undefined)).toBe("medium");
    expect(d(9)).toBe("very_hard");
    expect(d(-3)).toBe("easy");
    expect(d(Number.NaN)).toBe("medium");
  });

  it("안전 검사 실패는 err", () => {
    const r = assembleVariant(input(gen({ prompt: "![x](a.png)" })));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("image");
  });

  it("검증 실패(정답 범위 밖·선지 3개)는 err", () => {
    expect(assembleVariant(input(gen({ correctIndex: 9 }))).ok).toBe(false);
    expect(assembleVariant(input(gen({ choices: gen().choices.slice(0, 3) }))).ok).toBe(false);
  });

  it("단원 없음·선택 필드 없음도 조립된다", () => {
    const r = assembleVariant({ source: { subjectName: "과목", parentQuestionId: "p" }, item: { prompt: "q", choices: [{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }], correctIndex: 0 }, number: 1 });
    expect(r.ok && r.data.unitPath).toBeNull();
    expect(r.ok && r.data.evidenceChunkIds).toEqual([]);
  });
});
