import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("proxy 와 업로드 본문 (D-047)", () => {
  it("proxy 는 요청 본문을 읽지 않는다(업로드 라우트가 본문을 그대로 받는다)", () => {
    const src = readFileSync(new URL("./proxy.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/request\.(body|formData|arrayBuffer|blob|text|json)\b|\.clone\(\)\.(body|formData|arrayBuffer|text|json)/);
  });
});

describe("proxy 의 로그인 확인 (2026-12-26 결정)", () => {
  const src = readFileSync(new URL("./proxy.ts", import.meta.url), "utf8");
  it("Auth 서버 왕복(getUser)이 아니라 토큰 서명 검사(getClaims)로 세션을 갱신·확인한다", () => {
    expect(src).not.toMatch(/auth\.getUser\(/);
    expect(src).toMatch(/auth\s*\.getClaims\(\)/);
  });
  it("미리 불러오기 요청을 가려낸다", () => {
    expect(src).toMatch(/isPrefetchRequest\(request\.headers\)/);
  });
});
