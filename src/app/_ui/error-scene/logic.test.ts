import { describe, expect, it } from "vitest";
import { maskEmail } from "./logic";

describe("maskEmail", () => {
  it("아이디 앞 세 글자만, 도메인은 숨긴다", () => {
    expect(maskEmail("someone@example.com")).toBe("som…@…");
    expect(maskEmail("ab@example.com")).toBe("ab@…");
  });
  it("이메일이 아니면 보이지 않는다", () => {
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail("")).toBeNull();
    expect(maskEmail("@example.com")).toBeNull();
    expect(maskEmail("no-at-sign")).toBeNull();
  });
});
