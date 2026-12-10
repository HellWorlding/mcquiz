import { describe, expect, it } from "vitest";
import { bodyCeiling, parseContentLength, UPLOAD_ENVELOPE_BYTES, UPLOAD_MAX_BYTES } from "./upload-limits";

describe("parseContentLength", () => {
  it("없으면 missing", () => expect(parseContentLength(null)).toEqual({ kind: "missing" }));
  it("숫자면 ok", () => expect(parseContentLength("123")).toEqual({ kind: "ok", bytes: 123 }));
  it.each(["abc", "-1", "1.5", "", "1e3", "12 34", "99999999999999999999"])("거짓·깨진 값 %j 은 invalid", (v) =>
    expect(parseContentLength(v)).toEqual({ kind: "invalid" }));
  it("본문 상한은 파일 상한에 여유를 더한다", () => expect(bodyCeiling()).toBe(UPLOAD_MAX_BYTES + UPLOAD_ENVELOPE_BYTES));
});
