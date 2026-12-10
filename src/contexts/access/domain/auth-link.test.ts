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

import { resolveNext } from "./auth-link";
describe("resolveNext", () => {
  const o = "https://q.example";
  it("type 별 기본값", () => {
    expect(resolveNext("recovery", null, null, o)).toBe("/account?reset=1");
    expect(resolveNext("signup", null, null, o)).toBe("/");
    expect(isOtpType("signup")).toBe(true);
  });
  it("next 가 우선, 위험한 값은 기본값", () => {
    expect(resolveNext("magiclink", "/saved", null, o)).toBe("/saved");
    expect(resolveNext("magiclink", "//evil.com", null, o)).toBe("/");
    expect(resolveNext("magiclink", "https://evil.com", null, o)).toBe("/");
  });
  it("redirect_to 는 같은 origin 일 때만 그 안의 next 를 쓴다", () => {
    const r = encodeURIComponent("/account?reset=1");
    expect(resolveNext("magiclink", null, `${o}/auth/confirm?next=${r}`, o)).toBe("/account?reset=1");
    expect(resolveNext("recovery", null, `https://evil.com/x?next=/steal`, o)).toBe("/account?reset=1");
    expect(resolveNext("magiclink", null, "not a url", o)).toBe("/");
  });
});
describe("safeNext 추가", () => {
  it("백슬래시·스킴·// 거부", () => {
    expect(safeNext("/\\evil.com")).toBe("/");
    expect(safeNext("javascript:alert(1)")).toBe("/");
    expect(safeNext("//evil.com/x")).toBe("/");
  });
});

describe("resolveNext redirect_to 원문", () => {
  const o = "https://q.example";
  const inner = "/saved?a=1&b=2&c=3";
  const url = `${o}/auth/confirm?next=${inner}`;
  it("안쪽 next 의 & 가 보존된다 (인코딩 0·1·2회)", () => {
    expect(resolveNext("magiclink", null, encodeURIComponent(url), o)).toBe(inner);
    expect(resolveNext("magiclink", null, encodeURIComponent(`${o}/auth/confirm?next=${encodeURIComponent(inner)}`), o)).toBe(inner);
    expect(resolveNext("magiclink", null, encodeURIComponent(encodeURIComponent(url)), o)).toBe("/");
  });
});

import { parseAuthHash, recoverDestination } from "./auth-link";
describe("parseAuthHash", () => {
  it("세션 해시", () => {
    expect(parseAuthHash("#access_token=a&refresh_token=r&expires_in=3600&type=recovery")).toEqual({ kind: "session", accessToken: "a", refreshToken: "r", type: "recovery" });
  });
  it("오류 해시", () => {
    expect(parseAuthHash("#error=access_denied&error_code=otp_expired&error_description=x")).toEqual({ kind: "error" });
  });
  it("없거나 토큰 하나만 있으면 none", () => {
    expect(parseAuthHash("")).toEqual({ kind: "none" });
    expect(parseAuthHash("#access_token=a")).toEqual({ kind: "none" });
  });
});
describe("recoverDestination", () => {
  it("type 별 기본값과 safeNext", () => {
    expect(recoverDestination("recovery", null)).toBe("/account?reset=1");
    expect(recoverDestination("magiclink", null)).toBe("/");
    expect(recoverDestination("signup", "/saved")).toBe("/saved");
    expect(recoverDestination("recovery", "//evil.com")).toBe("/account?reset=1");
  });
});

describe("safeNext 열린 리다이렉트", () => {
  it.each(["/\t/evil.com", "/\n/evil.com", "/%09/evil.com", "/%0a/evil.com", "/%0d/evil.com", "/%5cevil.com", "/\\evil.com", "//evil.com", "javascript:alert(1)", "https://evil.com", "/%zz"])("%j 거부", (v) => {
    expect(safeNext(v)).toBe("/");
  });
  it("정상 경로는 통과", () => {
    expect(safeNext("/saved?a=1&b=2")).toBe("/saved?a=1&b=2");
  });
});
describe("parseAuthHash type 검사", () => {
  it("모르는 type 은 error", () => {
    expect(parseAuthHash("#access_token=a&refresh_token=r&type=evil")).toEqual({ kind: "error" });
    expect(parseAuthHash("#access_token=a&refresh_token=r")).toEqual({ kind: "error" });
    expect(parseAuthHash("#access_token=a&refresh_token=r&type=invite").kind).toBe("session");
  });
});
