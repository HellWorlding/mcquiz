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

describe("D-022 remarkProbe — 리뷰 반영 (I-3·I-4)", () => {
  it("I-3 화면과 같은 전처리: 구분선 없는 파이프 표는 보정한 뒤 판정한다", async () => {
    // 보정 전에는 문단 안의 글자, 보정 후에는 표 — 어느 쪽이든 글자는 그대로
    expect(await changed("앞 글\n| a | b |\n| c | d |")).toBe(false);
    // 보정 뒤 표 머리보다 칸이 많은 줄은 머리를 늘리므로 글자가 사라지지 않는다
    expect(await changed("| a | b |\n| c | d | e |")).toBe(false);
  });

  it("I-4a 4칸 들여쓴 줄이 코드 블록이 되면 깨짐", async () => {
    expect(await reasons("    보기 ㄱ. 가\n    ㄴ. 나")).toContain("코드 블록");
    expect(await reasons("다음 보기\n\n    ㄱ. 가")).toContain("코드 블록");
  });

  it("I-4b 문단 줄 머리 공백 2칸 이상이 사라지면 깨짐 (목록 항목 안은 항목 내용 열 기준)", async () => {
    expect(await reasons("다음 보기\n  ㄱ. 가\n  ㄴ. 나")).toContain("줄 머리 공백");
    expect(await reasons("  보기")).toContain("줄 머리 공백");
    expect(await changed("다음 보기\n ㄱ. 가")).toBe(false); // 1칸은 보지 않는다
    expect(await changed("1. 가\n   나")).toBe(false);
    expect(await changed("- 가\n  - 나")).toBe(false);
    expect(await reasons("1. 가\n     나")).toContain("줄 머리 공백");
  });

  it("I-4c 연속 공백·여러 빈 줄이 접히는 것은 깨짐이 아니다", async () => {
    expect(await changed("가  나   다")).toBe(false);
    expect(await changed("가\n\n\n\n나")).toBe(false);
  });

  it("I-4d 줄 머리 * / + 가 글머리표가 되면 깨짐 (- 와 번호 목록은 그대로)", async () => {
    expect(await reasons("* 단, 예외")).toContain("글머리표");
    expect(await reasons("+ 덧붙임")).toContain("글머리표");
    expect(await changed("- 가\n- 나")).toBe(false);
  });

  it("표 칸의 \\| 이스케이프는 깨짐이 아니다", async () => {
    expect(await changed("| a\\|b |\n|---|\n| c |")).toBe(false);
    expect(await changed("| a\\|b | x |\n| c | d |")).toBe(false);
  });

  it("4칸 이상 들여쓴 닫는 울타리는 닫힘이 아니다 (원본 줄로 검사)", async () => {
    expect(await reasons("```\nx\n    ```")).toContain("닫히지 않은 ```");
    expect(await changed("```\nx\n   ```")).toBe(false);
    expect(await changed("  ```\n  x\n  ```")).toBe(false);
    expect(await changed("- 가\n  ```\n  x\n  ```")).toBe(false);
  });

  it("정식 표에서 머리보다 많은 칸의 글자가 사라지면 깨짐", async () => {
    expect(await reasons("| a | b |\n|---|---|\n| 1 | 2 | 3 |")).toContain("칸이 많은");
    expect(await changed("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(false);
  });
});
