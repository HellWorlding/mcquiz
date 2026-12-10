import { describe, expect, it } from "vitest";
import { UPLOAD_LIMITS } from "../domain/upload-file";
import { safeExtract, type FileSniffer, type PdfExtractResult, type PdfExtractor, type SafeExtractDeps } from "./safe-extract";

const enc = (s: string) => new TextEncoder().encode(s);
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]); // %PDF-1.4
const bin = (...head: number[]) => new Uint8Array([...head, 1, 2, 3, 4, 5, 6, 7, 8]);
const PE = bin(0x4d, 0x5a); // MZ
const ELF = bin(0x7f, 0x45, 0x4c, 0x46);
const ZIP = bin(0x50, 0x4b, 0x03, 0x04);

/** 앞 바이트만 보는 가짜 판별기 */
const sniffer: FileSniffer = {
  async sniff(b) {
    const h = Array.from(b.subarray(0, 4));
    if (h[0] === 0x25 && h[1] === 0x50) return { mime: "application/pdf" };
    if (h[0] === 0x4d && h[1] === 0x5a) return { mime: "application/x-msdownload" };
    if (h[0] === 0x7f && h[1] === 0x45) return { mime: "application/x-elf" };
    if (h[0] === 0x50 && h[1] === 0x4b) return { mime: "application/zip" };
    return null;
  },
};

/** 가짜 추출기: 받은 옵션을 기록하고 정해진 결과를 돌려준다 */
function fakePdf(result: PdfExtractResult = { kind: "ok", pages: 0, parts: [] }) {
  const calls: { maxPages: number; maxChars: number; deadlineMs: number }[] = [];
  const reader: PdfExtractor = {
    async extract(_b, opts) {
      calls.push(opts);
      return result;
    },
  };
  return { reader, calls };
}
const okPdf = (...parts: string[]): PdfExtractResult => ({ kind: "ok", pages: parts.length, parts });
const run = (name: string, bytes: Uint8Array, pdf: PdfExtractor = fakePdf().reader, extra: Partial<SafeExtractDeps> = {}) =>
  safeExtract({ sniffer, pdf, ...extra }, { filename: name, bytes });
const code = (r: Awaited<ReturnType<typeof run>>) => (r.ok ? "ok" : r.code);

describe("겹 3 종류 판별: 위장 파일 실바이트", () => {
  it.each([
    ["PE", PE],
    ["ELF", ELF],
    ["zip", ZIP],
  ])("%s 를 pdf·txt·md 로 바꾼 이름은 거부", async (_n, bytes) => {
    for (const f of ["a.pdf", "a.txt", "a.md"]) expect(code(await run(f, bytes))).toBe("unsupported");
  });
  it("svg·잘못된 UTF-8 은 .txt/.md 로 위장해도 거부", async () => {
    const svg = enc('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(code(await run("a.txt", svg))).toBe("unsupported");
    expect(code(await run("a.md", new Uint8Array([0xc3, 0x28, 0xa0, 0xa1])))).toBe("unsupported_encoding");
  });
  it("html 내용을 .pdf 로, pdf 를 .txt 로 바꾸면 불일치", async () => {
    expect(code(await run("a.pdf", enc("<!doctype html><html><body>x</body></html>")))).toBe("extension_mismatch");
    expect(code(await run("a.txt", PDF))).toBe("extension_mismatch");
  });
  it("확장자 .html 이어도 doctype·html·body 가 없으면 불일치", async () => {
    expect(code(await run("a.html", enc("<p>조각</p>")))).toBe("extension_mismatch");
    expect((await run("a.html", enc("<html><body><h1>제목</h1><p>본문</p></body></html>"))).ok).toBe(true);
  });
  it("빈 파일·크기 초과는 읽기 전에 거부", async () => {
    expect(code(await run("a.txt", new Uint8Array(0)))).toBe("empty");
    expect(code(await run("a.txt", enc("hello"), undefined, { limits: { ...UPLOAD_LIMITS, maxBytes: 4 } }))).toBe("too_large");
  });
});

describe("겹 4 구조 상한", () => {
  it("추출기에 쪽·글자 상한과 남은 시간을 넘긴다", async () => {
    const { reader, calls } = fakePdf(okPdf("글"));
    await run("a.pdf", PDF, reader);
    expect(calls[0]).toMatchObject({ maxPages: UPLOAD_LIMITS.maxPages, maxChars: UPLOAD_LIMITS.maxChars });
    expect(calls[0].deadlineMs).toBeLessThanOrEqual(UPLOAD_LIMITS.maxExtractMs);
  });
  it.each([
    [{ kind: "too_many_pages", pages: 201 } as const, "too_many_pages"],
    [{ kind: "encrypted" } as const, "encrypted"],
    [{ kind: "broken" } as const, "invalid_input"],
    [{ kind: "too_many_chars" } as const, "too_many_chars"],
    [{ kind: "timeout" } as const, "timeout"],
  ])("추출기 결과 %j → %s", async (result, expected) => {
    expect(code(await run("a.pdf", PDF, fakePdf(result).reader))).toBe(expected);
  });
  it("텍스트 층 없음(빈 쪽만) 거부", async () => {
    expect(code(await run("a.pdf", PDF, fakePdf(okPdf("", "", "")).reader))).toBe("no_text_layer");
  });
  it("글이 없는 txt 는 empty", async () => {
    expect(code(await run("a.txt", enc(" \n\t\u200B")))).toBe("empty");
  });
});

describe("겹 5 추출 상한과 계약", () => {
  it("추출기가 예외를 던져도 Result 로 돌려준다", async () => {
    const boom: PdfExtractor = { extract: () => Promise.reject(new Error("x")) };
    expect(code(await run("a.pdf", PDF, boom))).toBe("invalid_input");
  });
  it("판별기가 실패하면 거부한다(fail-closed)", async () => {
    const bad: FileSniffer = { sniff: () => Promise.reject(new Error("esm")) };
    expect(code(await run("a.txt", enc("hello"), undefined, { sniffer: bad }))).toBe("invalid_input");
  });
  it("다 읽었어도 총 시간이 넘으면 결과를 버린다(post_extract 재판정)", async () => {
    let t = 0;
    const now = () => (t += UPLOAD_LIMITS.maxExtractMs);
    expect(code(await run("a.pdf", PDF, fakePdf(okPdf("글")).reader, { now }))).toBe("timeout");
  });
  it("텍스트 글자 상한도 정제 뒤 post_extract 에서 판정", async () => {
    const r = await run("a.txt", enc("가".repeat(50)), undefined, { limits: { ...UPLOAD_LIMITS, maxChars: 40 } });
    expect(code(r)).toBe("too_many_chars");
  });
});

describe("인코딩·BOM·폴리글랏", () => {
  const u16le = (s: string) => new Uint8Array([0xff, 0xfe, ...Array.from(s).flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])]);
  it("UTF-8 BOM 은 허용하고 BOM 글자는 남지 않는다", async () => {
    const r = await run("a.txt", new Uint8Array([0xef, 0xbb, 0xbf, ...enc("안녕")]));
    expect(r.ok && r.data.text).toBe("안녕");
  });
  it("UTF-16(BOM 있음·없음)과 CP949 는 'UTF-8 만' 안내 코드", async () => {
    expect(code(await run("a.txt", u16le("안녕하세요")))).toBe("unsupported_encoding");
    const noBom = u16le("hello world").subarray(2);
    expect(code(await run("a.md", noBom))).toBe("unsupported_encoding");
    const cp949 = new Uint8Array([0xbe, 0xc8, 0xb3, 0xe7, 0xc7, 0xcf, 0xbc, 0xbc, 0xbf, 0xe4]); // "안녕하세요"
    expect(code(await run("a.txt", cp949))).toBe("unsupported_encoding");
  });
  it("NUL 이 조금 섞인 바이너리는 인코딩 안내가 아니라 미지원", async () => {
    expect(code(await run("a.txt", new Uint8Array([...enc("a".repeat(100)), 0])))).toBe("unsupported");
  });
  it("앞 4100바이트 이후에만 바이너리가 있어도 거부", async () => {
    const tail = new Uint8Array([...enc("a".repeat(5000)), 0xff, 0xfe, 0xfd, 0x80]);
    expect(code(await run("a.txt", tail))).toBe("unsupported_encoding");
    expect(code(await run("a.txt", new Uint8Array([...enc("a".repeat(5000)), 0, 0, 0])))).toBe("unsupported");
  });
  it("zip 이 앞인 PDF 폴리글랏은 거부", async () => {
    expect(code(await run("a.pdf", new Uint8Array([...ZIP, ...PDF])))).toBe("unsupported");
  });
  it("PDF 가 앞이면 pdf 로만 처리하고 뒤의 zip 은 읽지 않는다", async () => {
    const { reader, calls } = fakePdf(okPdf("글"));
    expect(code(await run("a.pdf", new Uint8Array([...PDF, ...ZIP]), reader))).toBe("ok");
    expect(calls).toHaveLength(1);
  });
  it("미지원 확장자는 판별·디코드 전에 거부", async () => {
    let called = 0;
    const counting: FileSniffer = { sniff: async () => (called++, null) };
    expect(code(await run("a.exe", enc("hi"), undefined, { sniffer: counting }))).toBe("unsupported");
    expect(called).toBe(0);
  });
});

describe("겹 6 정제와 정상 경로", () => {
  it("pdf: 쪽 표시를 붙이고 제어·bidi 문자를 지운다", async () => {
    const r = await run("a.pdf", PDF, fakePdf(okPdf("첫\u202E쪽\u0007", "", "셋째")).reader);
    expect(r).toMatchObject({ ok: true, data: { kind: "pdf", pages: 3, text: "[p.1]\n첫쪽\n\n[p.3]\n셋째", removed: 2 } });
  });
  it("사용자 본문에 적힌 [p.N] 은 글자 수에서 빼지 않는다 (pdf 의 쪽 표지만 뺀다)", async () => {
    const t = await run("a.txt", enc("보기 [p.3] 참조"));
    expect(t.ok && t.data.chars).toBe("보기 [p.3] 참조".length);
    const p = await run("a.pdf", PDF, fakePdf(okPdf("가나", "다라")).reader);
    expect(p.ok && p.data.chars).toBe("[p.1]\n가나\n\n[p.2]\n다라".replace(/\[p\.\d\]/g, "").trim().length);
  });
  it("긴 한 줄은 강제 줄바꿈", async () => {
    const r = await run("a.txt", enc("x".repeat(UPLOAD_LIMITS.maxLineChars + 1)));
    expect(r.ok && r.data.text.split("\n").length).toBe(2);
  });
  it("html 은 평문으로, md 는 그대로", async () => {
    const h = await run("a.html", enc("<!doctype html><html><body><h1>제목</h1><p>본문</p></body></html>"));
    expect(h.ok && h.data.text).toContain("본문");
    expect(h.ok && h.data.text).not.toContain("<p>");
    const m = await run("a.md", enc("# 제목\n본문"));
    expect(m).toMatchObject({ ok: true, data: { kind: "md", text: "# 제목\n본문", pages: null } });
  });
  it("거부 문구는 사용자 문구", async () => {
    const r = await run("a.pdf", PDF, fakePdf({ kind: "encrypted" }).reader);
    expect(!r.ok && r.error).toContain("암호");
  });
});
