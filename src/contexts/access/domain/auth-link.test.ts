import { describe, expect, it } from "vitest";
import { isOtpType, safeNext } from "./auth-link";

describe("safeNext", () => {
  it("같은 사이트 경로만 통과", () => {
    expect(safeNext("/account?reset=1")).toBe("/account?reset=1");
    expect(safeNext("https://evil.com")).toBe("/");
    expect(safeNext("//evil.com")).toBe("/");
    expect(safeNext("/\\evil.com")).toBe("/");
    expect(safeNext(null)).toBe("/");
    expect(safeNext("x", "/account")).toBe("/account");
  });
});
describe("isOtpType", () => {
  it("허용 목록만", () => {
    expect(isOtpType("recovery")).toBe(true);
    expect(isOtpType("magiclink")).toBe(true);
    expect(isOtpType("invite")).toBe(false);
    expect(isOtpType(null)).toBe(false);
  });
});
