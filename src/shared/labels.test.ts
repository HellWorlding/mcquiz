import { describe, expect, it } from "vitest";
import { cleanExplanation, startsWithYear, titleHasOwnNumber, unitLabel } from "./labels";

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

describe("unitLabel", () => {
  it("한글 제목에는 강 번호를 붙인다", () => {
    expect(unitLabel(3, "가상 단원 계획")).toBe("3강 - 가상 단원 계획");
  });
  it("제목에 번호가 이미 있으면 다시 붙이지 않는다", () => {
    expect(unitLabel(4, "1.3 평가 지표")).toBe("1.3 평가 지표");
    expect(unitLabel(7, "Unit 7: Character")).toBe("Unit 7: Character");
    expect(unitLabel(5, "2019.1 평가 지표")).toBe("2019.1 평가 지표");
  });
  it("연도로 시작하는 제목은 번호가 있는 것으로 보지 않는다 (연도를 강 번호로 착각하지 않기)", () => {
    expect(unitLabel(5, "2019 개정 지침")).toBe("5강 - 2019 개정 지침");
    expect(unitLabel(12, "2024학년도 기출")).toBe("12강 - 2024학년도 기출");
    expect(unitLabel(2, "15 개정 사항")).toBe("2강 - 15 개정 사항");
    expect(unitLabel(9, "2019 Curriculum Update")).toBe("9. 2019 Curriculum Update");
  });
  it("번호가 없으면 제목 그대로", () => {
    expect(unitLabel(null, "2019 개정 지침")).toBe("2019 개정 지침");
  });
});

describe("titleHasOwnNumber · startsWithYear", () => {
  it("연도로 시작하면 자체 번호가 아니다", () => {
    expect(startsWithYear("2019 개정 지침")).toBe(true);
    expect(startsWithYear("2019.1 평가")).toBe(false);
    expect(titleHasOwnNumber("2019 개정 지침")).toBe(false);
    expect(titleHasOwnNumber("Lesson 3 관계대명사")).toBe(true);
    expect(titleHasOwnNumber("1.2 모델")).toBe(true);
  });
});
