import { describe, expect, it } from "vitest";
import { remarkProbe } from "./markdown-probe";

const changed = async (t: string) => (await remarkProbe(t)).changed;
const reasons = async (t: string) => (await remarkProbe(t)).reasons.join(" / ");

describe("D-022 remarkProbe — 마크다운으로 그리면 글자가 달라지는가", () => {
  it("평범한 글·의도한 마크다운(표·코드·수식·목록·HTML)은 그대로", async () => {
    for (const t of [
      "다음 중 옳은 것은?",
      "가격은 $200 에서 $300 사이",
      "범위는 3~5개, 10~20%",
      "<요구사항> 을 읽고 답하라. a < b",
      "| 열 | 값 |\n|---|---|\n| a | 1 |",
      "| a | b |\n| c | d |",
      "```sql\nSELECT * FROM t;\n```",
      "인라인 `a*b*c` 코드",
      "행렬 $$\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$$",
      "$$\nx^2\n$$",
      "1. 첫째\n2. 둘째",
      "- 가\n- 나",
      "snake_case_name 과 file_name",
      "https://example.com/a_b_c 참고",
      "C:\\Users\\me",
      "줄 하나\n줄 둘",
    ]) {
      expect({ t, changed: await changed(t) }).toEqual({ t, changed: false });
    }
  });

  it("강조·제목·인용·구분선·링크는 깨짐 (이유 포함)", async () => {
    expect(await changed("2*3*4 = 24")).toBe(true);
    expect(await reasons("2*3*4 = 24")).toContain("기울임");
    expect(await reasons("__init__ 메서드")).toContain("굵게");
    expect(await reasons("# 주석")).toContain("제목");
    expect(await reasons("제목\n---")).toContain("===");
    expect(await reasons("> 참고")).toContain("인용");
    expect(await reasons("앞\n\n***\n\n뒤")).toContain("구분선");
    expect(await reasons("[보기](가)")).toContain("링크");
    expect(await reasons("~~취소~~")).toContain("취소선");
  });

  it("이스케이프·엔티티·닫히지 않은 울타리·$$·번호 바뀜", async () => {
    expect(await reasons("a\\*b")).toContain("이스케이프");
    expect(await reasons("&amp; 기호")).toContain("엔티티");
    expect(await reasons("```\nSELECT 1;")).toContain("닫히지 않은 ```");
    expect(await reasons("$$\nx = 1\n\n뒤 글")).toContain("$$");
    expect(await reasons("3. 셋\n5. 다섯")).toContain("번호 목록");
  });
});
