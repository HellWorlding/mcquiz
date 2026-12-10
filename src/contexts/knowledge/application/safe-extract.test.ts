import { describe, expect, it } from "vitest";
import { UPLOAD_LIMITS } from "../domain/upload-file";
import { safeExtract, type FileSniffer, type PdfDocument, type PdfOpenResult, type PdfReader, type SafeExtractDeps } from "./safe-extract";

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

type FakePdf = { pages: string[]; read?: (n: number) => Promise<string>; opened?: PdfOpenResult["kind"] };
function fakePdf(f: FakePdf = { pages: [] }) {
  const log = { closed: 0, reads: 0 };
  const reader: PdfReader = {
    async open() {
      if (f.opened === "encrypted") return { kind: "encrypted" };
      if (f.opened === "broken") return { kind: "broken" };
      const doc: PdfDocument = {
        pageCount: f.pages.length,
        async readPage(n) {
          log.reads++;
          return f.read ? f.read(n) : f.pages[n - 1];
        },
        async close() {
          log.closed++;
        },
      };
      return { kind: "ok", doc };
    },
  };
  return { reader, log };
}
const run = (name: string, bytes: Uint8Array, pdf: PdfReader = fakePdf().reader, extra: Partial<SafeExtractDeps> = {}) =>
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
    expect(code(await run("a.md", new Uint8Array([0xc3, 0x28, 0xa0, 0xa1])))).toBe("unsupported");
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
  it("쪽 수 초과는 한 쪽도 읽지 않고 거부", async () => {
    const { reader, log } = fakePdf({ pages: Array(UPLOAD_LIMITS.maxPages + 1).fill("글") });
    expect(code(await run("a.pdf", PDF, reader))).toBe("too_many_pages");
    expect(log.reads).toBe(0);
    expect(log.closed).toBe(1);
  });
  it("암호화 PDF 거부", async () => {
    expect(code(await run("a.pdf", PDF, fakePdf({ pages: [], opened: "encrypted" }).reader))).toBe("encrypted");
  });
  it("열리지 않는 PDF 는 invalid_input", async () => {
    expect(code(await run("a.pdf", PDF, fakePdf({ pages: [], opened: "broken" }).reader))).toBe("invalid_input");
  });
  it("텍스트 층 없음(빈 쪽만) 거부", async () => {
    const { reader, log } = fakePdf({ pages: ["", "  \n", ""] });
    expect(code(await run("a.pdf", PDF, reader))).toBe("no_text_layer");
    expect(log.closed).toBe(1);
  });
  it("글이 없는 txt 는 empty", async () => {
    expect(code(await run("a.txt", enc(" \n\t​")))).toBe("empty");
  });
});

describe("겹 5 추출 상한", () => {
  it("쪽 단위 누적 글자가 넘으면 거기서 멈춘다", async () => {
    const { reader, log } = fakePdf({ pages: ["가".repeat(60), "나".repeat(60), "다".repeat(60), "라"] });
    const r = await run("a.pdf", PDF, reader, { limits: { ...UPLOAD_LIMITS, maxChars: 100 } });
    expect(code(r)).toBe("too_many_chars");
    expect(log.reads).toBe(2);
    expect(log.closed).toBe(1);
  });
  it("쪽 읽기가 멈추면 시간 초과로 거부하고 문서를 닫는다", async () => {
    const { reader, log } = fakePdf({ pages: ["a", "b"], read: () => new Promise<string>(() => undefined) });
    const r = await run("a.pdf", PDF, reader, { limits: { ...UPLOAD_LIMITS, maxExtractMs: 20 } });
    expect(code(r)).toBe("timeout");
    expect(log.closed).toBe(1);
  });
  it("다 읽었어도 총 시간이 넘으면 결과를 버린다(post_extract 재판정)", async () => {
    let t = 0;
    const now = () => (t += UPLOAD_LIMITS.maxExtractMs);
    expect(code(await run("a.pdf", PDF, fakePdf({ pages: ["글"] }).reader, { now }))).toBe("timeout");
  });
  it("텍스트 글자 상한도 정제 뒤 post_extract 에서 판정", async () => {
    const r = await run("a.txt", enc("가".repeat(50)), undefined, { limits: { ...UPLOAD_LIMITS, maxChars: 40 } });
    expect(code(r)).toBe("too_many_chars");
  });
});

describe("겹 6 정제와 정상 경로", () => {
  it("pdf: 쪽 표시를 붙이고 제어·bidi 문자를 지운다", async () => {
    const r = await run("a.pdf", PDF, fakePdf({ pages: ["첫‮쪽\u0007", "", "셋째"] }).reader);
    expect(r).toMatchObject({ ok: true, data: { kind: "pdf", pages: 3, text: "[p.1]\n첫쪽\n\n[p.3]\n셋째", removed: 2 } });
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
    const r = await run("a.pdf", PDF, fakePdf({ pages: [], opened: "encrypted" }).reader);
    expect(!r.ok && r.error).toContain("암호");
  });
});
