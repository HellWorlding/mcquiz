import { describe, expect, it } from "vitest";
import { parseGenerated } from "./generated-item";

const U1 = "3f2b8c1e-5a4d-4e6f-8a9b-0c1d2e3f4a5b";
const U2 = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const item = (over: Record<string, unknown> = {}) => ({
  prompt: "질문",
  choices: [{ text: "가" }, { text: "나", explanation: "나 해설" }, { text: "다" }, { text: "라" }],
  correctIndex: 1,
  ...over,
});
const run = (over?: Record<string, unknown>) => parseGenerated({ items: [item(over)] });

describe("parseGenerated", () => {
  it("정상 항목을 통과시키고 문자열을 다듬는다", () => {
    const r = run({ prompt: "  질문  ", difficulty: 3, evidenceChunkIds: [U1, U1.toUpperCase(), U2] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data[0].prompt).toBe("질문");
      expect(r.data[0].choices[1].explanation).toBe("나 해설");
      expect(r.data[0].evidenceChunkIds).toEqual([U1, U2]);
    }
  });
  it("선지 5개 허용, 3개·6개 거부", () => {
    const c = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `선지${i}` }));
    expect(run({ choices: c(5) }).ok).toBe(true);
    for (const n of [3, 6]) {
      const r = run({ choices: c(n) });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("항목 1 > choices");
    }
  });
  it("correctIndex 범위·정수", () => {
    for (const v of [-1, 4, 1.5]) expect(run({ correctIndex: v }).ok).toBe(false);
    const r = run({ correctIndex: 4 });
    if (!r.ok) expect(r.error).toContain("correctIndex");
  });
  it("빈·공백 문자열 거부", () => {
    expect(run({ prompt: "   " }).ok).toBe(false);
    expect(run({ choices: [{ text: "" }, { text: "나" }, { text: "다" }, { text: "라" }] }).ok).toBe(false);
    expect(run({ explanation: " " }).ok).toBe(false);
  });
  it("선지 본문 중복 거부 (공백·대소문자 무시)", () => {
    const r = run({ choices: [{ text: "Abc" }, { text: "abc " }, { text: "다" }, { text: "라" }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("선지 2");
  });
  it("길이 상한", () => {
    expect(run({ prompt: "가".repeat(2000) }).ok).toBe(true);
    expect(run({ prompt: "가".repeat(2001) }).ok).toBe(false);
    expect(run({ choices: [{ text: "가".repeat(501) }, { text: "나" }, { text: "다" }, { text: "라" }] }).ok).toBe(false);
    expect(run({ explanation: "가".repeat(2001) }).ok).toBe(false);
    expect(run({ choices: [{ text: "가", explanation: "해".repeat(2001) }, { text: "나" }, { text: "다" }, { text: "라" }] }).ok).toBe(false);
  });
  it("선지 중복: 전각·NFD·제로폭도 같은 선지", () => {
    const dup = (a: string, b: string) => run({ choices: [{ text: a }, { text: b }, { text: "다" }, { text: "라" }] }).ok;
    expect(dup("ABC", "ＡＢＣ")).toBe(false);
    expect(dup("가", "가")).toBe(false);
    expect(dup("ab", "a\u200Bb")).toBe(false);
    expect(dup("a  b", "A b")).toBe(false);
    expect(dup("abc", "abd")).toBe(true);
  });
  it("근거 조각 id: uuid 만, 최대 20개, 초대형 문자열 거부", () => {
    expect(run({ evidenceChunkIds: ["c1"] }).ok).toBe(false);
    expect(run({ evidenceChunkIds: ["가".repeat(100000)] }).ok).toBe(false);
    expect(run({ evidenceChunkIds: Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`) }).ok).toBe(false);
    expect(run({ evidenceChunkIds: [] }).ok).toBe(true);
  });
  it("항목 수는 maxItems(기본 5)개로 자른다", () => {
    const many = { items: Array.from({ length: 8 }, () => item()) };
    const d = parseGenerated(many);
    expect(d.ok && d.data.length).toBe(5);
    const three = parseGenerated(many, { maxItems: 3 });
    expect(three.ok && three.data.length).toBe(3);
    const bad = { items: [item(), item(), item({ prompt: "" })] };
    expect(parseGenerated(bad, { maxItems: 2 }).ok).toBe(true);
    expect(parseGenerated(bad, { maxItems: 3 }).ok).toBe(false);
  });
  it("난이도는 1~4 만", () => {
    expect(run({ difficulty: 5 }).ok).toBe(false);
    expect(run({ difficulty: 0 }).ok).toBe(false);
  });
  it("모양이 틀리면 오류 (예외 없음)", () => {
    for (const bad of [null, "x", {}, { items: [] }, { items: "a" }, { items: [null] }]) expect(parseGenerated(bad).ok).toBe(false);
  });
  it("오류에 몇 번째 항목인지 적는다", () => {
    const r = parseGenerated({ items: [item(), item({ prompt: "" })] });
    expect(!r.ok && r.error).toContain("항목 2");
  });
});
