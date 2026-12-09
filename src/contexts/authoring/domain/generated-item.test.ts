import { describe, expect, it } from "vitest";
import { parseGenerated } from "./generated-item";

const item = (over: Record<string, unknown> = {}) => ({
  prompt: "질문",
  choices: [{ text: "가" }, { text: "나", explanation: "나 해설" }, { text: "다" }, { text: "라" }],
  correctIndex: 1,
  ...over,
});
const run = (over?: Record<string, unknown>) => parseGenerated({ items: [item(over)] });

describe("parseGenerated", () => {
  it("정상 항목을 통과시키고 문자열을 다듬는다", () => {
    const r = run({ prompt: "  질문  ", difficulty: 3, evidenceChunkIds: ["c1"] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data[0].prompt).toBe("질문");
      expect(r.data[0].choices[1].explanation).toBe("나 해설");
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
