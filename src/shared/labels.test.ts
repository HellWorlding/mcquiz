import { describe, expect, it } from "vitest";
import { cleanExplanation } from "./labels";

describe("cleanExplanation", () => {
  it("(정답) 표시를 지우고 글자 사이 연속 공백만 줄인다", () => {
    expect(cleanExplanation("(정답)  맞다.   왜냐하면")).toBe("맞다. 왜냐하면");
  });
  it("빈 줄·코드 울타리·들여쓰기는 남긴다 (마크다운 해설)", () => {
    const src = "설명\n\n```python\nif x:\n    print(1)\n```";
    expect(cleanExplanation(src)).toBe(src);
  });
  it("첫 줄 들여쓰기는 남기고 앞의 빈 줄과 뒤 공백만 지운다", () => {
    expect(cleanExplanation("\n\n    print(1)\n    print(2)\n\n")).toBe("    print(1)\n    print(2)");
  });
  it("null 은 null", () => {
    expect(cleanExplanation(null)).toBeNull();
  });
});
