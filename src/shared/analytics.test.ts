import { describe, expect, it } from "vitest";
import { analyticsEnabled, analyticsPath, analyticsReferrer, audienceOf, parseGroupCodes } from "./analytics";

describe("analyticsPath", () => {
  it("쿼리·해시를 떼고 끝 슬래시를 없앤다", () => {
    expect(analyticsPath("/learn/practice?cat=abc&edit=hide")).toBe("/learn/practice");
    expect(analyticsPath("/saved/#top")).toBe("/saved");
    expect(analyticsPath("/")).toBe("/");
    expect(analyticsPath("//learn//roadmap/")).toBe("/learn/roadmap");
  });
  it("인증·OAuth·API 경로는 보내지 않는다", () => {
    expect(analyticsPath("/auth/callback?code=x")).toBeNull();
    expect(analyticsPath("/oauth/consent?authorization_id=1")).toBeNull();
    expect(analyticsPath("/api/mcp")).toBeNull();
    expect(analyticsPath("/authoring")).toBe("/authoring");
  });
});

describe("analyticsEnabled", () => {
  it("운영 배포이고 측정 ID 모양이 맞을 때만 켠다", () => {
    expect(analyticsEnabled("G-AB12CD34", "production")).toBe(true);
    expect(analyticsEnabled("G-AB12CD34", "preview")).toBe(false);
    expect(analyticsEnabled("G-AB12CD34", undefined)).toBe(false);
    expect(analyticsEnabled("", "production")).toBe(false);
    expect(analyticsEnabled("UA-123", "production")).toBe(false);
  });
});

describe("기기 구분", () => {
  it("코드 목록은 16자 이상 코드와 me·near 만 받는다", () => {
    const m = parseGroupCodes(" aaaaBBBBccccDDDD:me, eeeeFFFFgggg_-HH:near, short:me, iiiiJJJJkkkkLLLL:boss, :me ");
    expect([...m.entries()]).toEqual([
      ["aaaaBBBBccccDDDD", "me"],
      ["eeeeFFFFgggg_-HH", "near"],
    ]);
    expect(parseGroupCodes("").size).toBe(0);
    expect(parseGroupCodes("aaaaBBBBccccDDDD:me:extra").size).toBe(0);
  });
  it("쿠키 값은 아는 구분만 받는다", () => {
    expect(audienceOf("me")).toBe("me");
    expect(audienceOf("near")).toBe("near");
    expect(audienceOf("admin")).toBeNull();
    expect(audienceOf(undefined)).toBeNull();
  });
});

describe("analyticsReferrer", () => {
  it("같은 사이트는 다듬은 경로, 다른 사이트는 출처만, 깨진 값은 빈 글자", () => {
    const o = "https://mcquiz.site";
    expect(analyticsReferrer("https://mcquiz.site/learn/practice?cat=x#a", o)).toBe("https://mcquiz.site/learn/practice");
    expect(analyticsReferrer("https://mcquiz.site/auth/callback?code=1", o)).toBe("https://mcquiz.site");
    expect(analyticsReferrer("https://www.google.com/search?q=secret", o)).toBe("https://www.google.com");
    expect(analyticsReferrer("", o)).toBe("");
  });
});
