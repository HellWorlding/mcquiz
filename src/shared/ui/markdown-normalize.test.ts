import { describe, expect, it } from "vitest";
import { countCells, normalizeLooseTables } from "./markdown-normalize";

describe("normalizeLooseTables", () => {
  it("구분선 없는 파이프 표에 첫 줄 뒤 구분선을 넣는다", () => {
    const src = "| 이름 | 값 |\n| a | 1 |\n| b | 2 |";
    expect(normalizeLooseTables(src)).toBe("| 이름 | 값 |\n| --- | --- |\n| a | 1 |\n| b | 2 |");
  });

  it("이미 구분선이 있으면 그대로 둔다", () => {
    const src = "| a | b |\n|---|:--:|\n| 1 | 2 |";
    expect(normalizeLooseTables(src)).toBe(src);
  });

  it("앞뒤 문단과 붙어 있으면 빈 줄로 떼어 낸다", () => {
    const src = "다음 표를 보고 답하시오.\n| x | y |\n| 1 | 2 |\n위 표에서 옳은 것은?";
    expect(normalizeLooseTables(src)).toBe("다음 표를 보고 답하시오.\n\n| x | y |\n| --- | --- |\n| 1 | 2 |\n\n위 표에서 옳은 것은?");
  });

  it("파이프 줄이 한 줄뿐이면 표로 만들지 않는다", () => {
    const src = "앞\n| 혼자 |\n뒤";
    expect(normalizeLooseTables(src)).toBe(src);
  });

  it("코드 울타리 안의 파이프 줄은 건드리지 않는다", () => {
    const src = "```\n| a | b |\n| 1 | 2 |\n```\n| c | d |\n| 3 | 4 |";
    expect(normalizeLooseTables(src)).toBe("```\n| a | b |\n| 1 | 2 |\n```\n\n| c | d |\n| --- | --- |\n| 3 | 4 |");
  });

  it("~~~ 울타리와 긴 ``` 울타리도 닫힐 때까지 건너뛴다", () => {
    const src = "~~~sql\n| a | b |\n| 1 | 2 |\n~~~";
    expect(normalizeLooseTables(src)).toBe(src);
    const src2 = "````md\n```\n| a | b |\n| 1 | 2 |\n```\n````";
    expect(normalizeLooseTables(src2)).toBe(src2);
  });

  it("파이프가 없는 글은 그대로 (빠른 길)", () => {
    expect(normalizeLooseTables("그냥 글\n둘째 줄")).toBe("그냥 글\n둘째 줄");
  });

  it("열 개수는 이스케이프된 \\| 를 칸으로 세지 않는다", () => {
    expect(countCells("| a | b \\| c |")).toBe(2);
    expect(countCells("|a|b|c|")).toBe(3);
  });

  it("4칸 들여쓴 파이프 줄(들여쓴 코드 블록)은 보정하지 않는다", () => {
    const src = "예시:\n\n    | a | b |\n    | 1 | 2 |\n";
    expect(normalizeLooseTables(src)).toBe(src);
  });

  it("목록 안에 들여쓴 울타리 속 파이프 줄도 보정하지 않는다", () => {
    const src = "- 항목\n\n    ```\n    | a | b |\n    | 1 | 2 |\n    ```\n";
    expect(normalizeLooseTables(src)).toBe(src);
  });

  it("칸 수가 들쭉날쭉하면 가장 많은 칸 수로 머리·구분선을 맞춰 내용이 사라지지 않게 한다", () => {
    const out = normalizeLooseTables("| 구분 |\n| A | B | C |");
    expect(out).toBe("| 구분 | | |\n| --- | --- | --- |\n| A | B | C |");
  });

  it("절댓값·연산자 표기는 표로 보정하지 않는다", () => {
    const src = "|x| ≥ |y|\n|a| + |b|";
    expect(normalizeLooseTables(src)).toBe(src);
  });

  it("연산자 설명 표(머리는 글자, 본문 칸이 연산자)는 보정한다", () => {
    expect(normalizeLooseTables("| 연산자 | 의미 |\n| + | 덧셈 |")).toBe("| 연산자 | 의미 |\n| --- | --- |\n| + | 덧셈 |");
  });

  it("첫 줄에 연산자가 없는 절댓값 묶음도 보존한다", () => {
    const src = "|x|\n|a| + |b|";
    expect(normalizeLooseTables(src)).toBe(src);
  });

  it("마지막 칸이 연산자인 설명 표도 보정한다", () => {
    expect(normalizeLooseTables("| 이름 | 기호 |\n| 덧셈 | + |")).toBe("| 이름 | 기호 |\n| --- | --- |\n| 덧셈 | + |");
  });
});
