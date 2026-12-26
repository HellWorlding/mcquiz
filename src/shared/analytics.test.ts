import { describe, expect, it } from "vitest";
import { analyticsEnabled, analyticsPath } from "./analytics";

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
