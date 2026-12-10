import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("proxy 와 업로드 본문 (D-047)", () => {
  it("proxy 는 요청 본문을 읽지 않는다(업로드 라우트가 본문을 그대로 받는다)", () => {
    const src = readFileSync(new URL("./proxy.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/request\.(body|formData|arrayBuffer|blob|text|json)\b|\.clone\(\)\.(body|formData|arrayBuffer|text|json)/);
  });
});
