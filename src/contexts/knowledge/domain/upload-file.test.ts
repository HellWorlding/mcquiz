import { describe, expect, it } from "vitest";
import { UPLOAD_LIMITS, UPLOAD_REJECT_MESSAGE, classifyTextBytes, exceedsByteLimit, judgeUpload, sanitizeText, type UploadProbe } from "./upload-file";

const base: UploadProbe = { stage: "pre_extract", extension: "pdf", content: "pdf", bytes: 1000 };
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

describe("입력 검증·단계·우선순위", () => {
  it("NaN·음수·비정수는 거부", () => {
    expect(code({ bytes: NaN })).toBe("invalid_input");
    expect(code({ bytes: -1 })).toBe("invalid_input");
    expect(code({ bytes: 1.5 })).toBe("invalid_input");
    expect(code({ pages: NaN })).toBe("invalid_input");
    expect(code({ chars: -5 })).toBe("invalid_input");
  });
  it("post_extract 는 쪽·글자 필수", () => {
    expect(code({ stage: "post_extract" })).toBe("invalid_input");
    expect(code({ stage: "post_extract", chars: 10 })).toBe("invalid_input");
    expect(code({ stage: "post_extract", chars: 10, pages: 3 })).toBe("pdf");
    expect(code({ stage: "post_extract", extension: "txt", content: "text", chars: 10 })).toBe("txt");
  });
  it("pdf 확장자+html 내용, md+pdf 내용은 불일치", () => {
    expect(code({ extension: "pdf", content: "html" })).toBe("extension_mismatch");
    expect(code({ extension: "md", content: "pdf" })).toBe("extension_mismatch");
  });
  it("우선순위: 크기 > 종류 > 확장자 > 쪽 > 글자", () => {
    expect(code({ bytes: 0, content: "binary" })).toBe("empty");
    expect(code({ extension: "txt", content: "pdf", pages: 999, chars: 9e9 })).toBe("extension_mismatch");
    expect(code({ pages: 999, chars: 9e9 })).toBe("too_many_pages");
  });
  it("상속 속성 이름은 확장자로 인정하지 않는다", () => {
    expect(code({ extension: "constructor", content: "text" })).toBe("unsupported");
    expect(code({ extension: "__proto__", content: "text" })).toBe("unsupported");
  });
  it("거부 문구가 모든 코드를 덮는다", () => {
    for (const c of ["invalid_input", "empty", "too_large", "unsupported", "extension_mismatch", "too_many_pages", "too_many_chars", "encrypted", "no_text_layer", "timeout"] as const)
      expect(UPLOAD_REJECT_MESSAGE[c].length).toBeGreaterThan(0);
  });
});

describe("텍스트 정제", () => {
  it("보이지 않는 문자·태그·변형 선택자 제거, ZWJ 는 유지", () => {
    expect(sanitizeText("a\u00ADb\u034Fc\u3164d\uFE0Fe\u{E0041}f\u2063g").text).toBe("abcdefg");
    expect(sanitizeText("👨\u200D👩").text).toBe("👨\u200D👩");
  });
  it("LS·PS·NEL·VT·FF 는 줄바꿈으로", () => {
    expect(sanitizeText("a\u2028b\u2029c\u0085d\u000Be\u000Cf").text).toBe("a\nb\nc\nd\ne\nf");
  });
  it("짝 없는 서로게이트는 U+FFFD", () => {
    expect(sanitizeText("a\uD800b").text).toBe("a\uFFFDb");
  });
  it("제거 뒤 NFC: e + 제로폭 + 결합 악센트", () => {
    expect(sanitizeText("e\u200B\u0301").text).toBe("\u00E9");
    expect(sanitizeText("e\u0301").text).toBe("\u00E9");
  });
  it("잘못된 줄 길이 값은 기본값으로", () => {
    expect(sanitizeText("abc", 0).text).toBe("abc");
    expect(sanitizeText("abc", -1).text).toBe("abc");
    expect(sanitizeText("abc", NaN).text).toBe("abc");
  });
  it("긴 줄은 강제 줄바꿈", () => {
    expect(sanitizeText("abcdefg", 3).text).toBe("abc\ndef\ng");
    expect(sanitizeText("x".repeat(20_001)).text.split("\n").length).toBe(2);
  });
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

describe("조각 29 사유 코드", () => {
  const post = { stage: "post_extract", pages: 3, chars: 10 } as const;
  it("chars=0: pdf 는 텍스트 층 없음, 그 밖은 빈 글", () => {
    expect(code({ ...post, chars: 0 })).toBe("no_text_layer");
    expect(code({ ...post, extension: "txt", content: "text", pages: undefined, chars: 0 })).toBe("empty");
  });
  it("암호화·시간 초과", () => {
    expect(code({ encrypted: true })).toBe("encrypted");
    expect(code({ ...post, elapsedMs: UPLOAD_LIMITS.maxExtractMs })).toBe("pdf");
    expect(code({ ...post, elapsedMs: UPLOAD_LIMITS.maxExtractMs + 1 })).toBe("timeout");
    expect(code({ ...post, elapsedMs: NaN })).toBe("invalid_input");
  });
});

describe("텍스트류 내용 판별", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const kind = (s: string | Uint8Array) => classifyTextBytes(typeof s === "string" ? enc(s) : s).content;
  it("일반 글·마크다운은 text", () => {
    expect(kind("# 제목\n본문 <b>굵게</b>")).toBe("text");
    expect(kind("a < b && c > d")).toBe("text");
  });
  it("html 은 doctype·html·body 가 있을 때만", () => {
    expect(kind("<!DOCTYPE html><p>x</p>")).toBe("html");
    expect(kind("  <HTML lang=ko><p>x</p>")).toBe("html");
    expect(kind("<div><body class=a>")).toBe("html");
    expect(kind("<div>조각</div><p>x</p>")).toBe("text");
  });
  it("svg·xml 문서는 거부", () => {
    expect(kind('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')).toBe("binary");
    expect(kind('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>')).toBe("binary");
    expect(kind('<?xml version="1.0"?><!DOCTYPE html><html><body>x</body></html>')).toBe("html");
  });
  it("UTF-8 아님·NUL·제어문자 많음은 binary", () => {
    expect(kind(new Uint8Array([0xff, 0xfe, 0x41, 0x80]))).toBe("binary");
    expect(kind("abc\u0000def")).toBe("binary");
    expect(kind("a\u0001\u0002\u0003b".repeat(5))).toBe("binary");
    expect(kind("탭\t줄\n바꿈\r\n은 제어문자 아님")).toBe("text");
  });
});
