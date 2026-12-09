import { describe, expect, it } from "vitest";
import { UPLOAD_LIMITS, exceedsByteLimit, judgeUpload, sanitizeText, type UploadProbe } from "./upload-file";

const base: UploadProbe = { extension: "pdf", content: "pdf", bytes: 1000 };
const code = (p: Partial<UploadProbe>) => {
  const v = judgeUpload({ ...base, ...p });
  return v.ok ? v.kind : v.code;
};

describe("UG10 종류 판별", () => {
  it("정상 케이스", () => {
    expect(code({})).toBe("pdf");
    expect(code({ extension: "MD", content: "text" })).toBe("md");
    expect(code({ extension: "txt", content: "text" })).toBe("txt");
    expect(code({ extension: "htm", content: "html" })).toBe("html");
    expect(code({ extension: "md", content: "html" })).toBe("md");
  });
  it("실행 파일 위장은 거부", () => {
    expect(code({ extension: "pdf", content: "binary" })).toBe("unsupported");
    expect(code({ extension: "txt", content: "binary" })).toBe("unsupported");
  });
  it("확장자 불일치·허용 밖 확장자", () => {
    expect(code({ extension: "txt", content: "pdf" })).toBe("extension_mismatch");
    expect(code({ extension: "pdf", content: "text" })).toBe("extension_mismatch");
    expect(code({ extension: "html", content: "text" })).toBe("extension_mismatch");
    expect(code({ extension: "exe", content: "text" })).toBe("unsupported");
    expect(code({ extension: "", content: "text" })).toBe("unsupported");
  });
});

describe("UG11 상한", () => {
  it("빈 파일", () => expect(code({ bytes: 0 })).toBe("empty"));
  it("파일 크기 경계", () => {
    expect(code({ bytes: UPLOAD_LIMITS.maxBytes })).toBe("pdf");
    expect(code({ bytes: UPLOAD_LIMITS.maxBytes + 1 })).toBe("too_large");
    expect(exceedsByteLimit(UPLOAD_LIMITS.maxBytes + 1)).toBe(true);
    expect(exceedsByteLimit(UPLOAD_LIMITS.maxBytes)).toBe(false);
  });
  it("쪽·글자 경계", () => {
    expect(code({ pages: 200 })).toBe("pdf");
    expect(code({ pages: 201 })).toBe("too_many_pages");
    expect(code({ chars: 2_000_000 })).toBe("pdf");
    expect(code({ chars: 2_000_001 })).toBe("too_many_chars");
  });
  it("크기 검사가 종류 검사보다 먼저", () => {
    expect(code({ bytes: UPLOAD_LIMITS.maxBytes + 1, content: "binary" })).toBe("too_large");
  });
});

describe("텍스트 정제", () => {
  it("bidi·제로폭·제어 문자 제거, 줄바꿈·탭 유지", () => {
    const r = sanitizeText("a‮b​c\u0000d\u0007e\tf\ng﻿");
    expect(r.text).toBe("abcde\tf\ng");
    expect(r.removed).toBe(5);
  });
  it("CRLF 는 LF 로, NFC 로 정규화", () => {
    expect(sanitizeText("a\r\nb\rc").text).toBe("a\nb\nc");
    expect(sanitizeText("한").text).toBe("한");
  });
  it("멀쩡한 글은 그대로", () => {
    expect(sanitizeText("안녕 world 😀").removed).toBe(0);
  });
});
