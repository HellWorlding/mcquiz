import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { safeExtract } from "../application/safe-extract";
import { fileSniffer, pdfReader, safeExtractDeps } from "./safe-extract-adapters";

/** 작은 PDF 를 코드로 만든다. texts[i] 가 빈 문자열이면 글자 없는 쪽 */
async function makePdf(texts: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const t of texts) {
    const page = doc.addPage([300, 200]);
    if (t) page.drawText(t, { x: 20, y: 100, size: 12, font });
  }
  return doc.save();
}
const pad = (head: number[], n = 64) => new Uint8Array([...head, ...new Array(n).fill(0)]);

describe("file-type 판별 (실바이트)", () => {
  it("PDF 는 pdf, 실행 파일·압축은 pdf 가 아닌 종류로 알아본다", async () => {
    expect((await fileSniffer.sniff(await makePdf(["hi"])))?.mime).toBe("application/pdf");
    expect((await fileSniffer.sniff(pad([0x4d, 0x5a, 0x90, 0x00])))?.mime).toBe("application/x-msdownload");
    expect((await fileSniffer.sniff(pad([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1])))?.mime).toBe("application/x-elf");
    expect(await fileSniffer.sniff(new TextEncoder().encode("그냥 글"))).toBeNull();
  });
  it("위장 파일은 safeExtract 가 거부한다", async () => {
    const pe = pad([0x4d, 0x5a, 0x90, 0x00]);
    const elf = pad([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
    for (const bytes of [pe, elf])
      for (const name of ["a.pdf", "a.txt", "a.md"]) {
        const r = await safeExtract(safeExtractDeps, { filename: name, bytes });
        expect(r.ok ? "ok" : r.code).toBe("unsupported");
      }
  });
});

// pdf-parse 첫 불러오기가 느리다(수 초)
describe("pdf-parse 어댑터 (실제 PDF)", { timeout: 30_000 }, () => {
  it("쪽별 텍스트를 읽는다", async () => {
    const r = await safeExtract(safeExtractDeps, { filename: "a.pdf", bytes: await makePdf(["Hello one", "", "Third page"]) });
    expect(r).toMatchObject({ ok: true, data: { kind: "pdf", pages: 3 } });
    expect(r.ok && r.data.text).toContain("[p.1]");
    expect(r.ok && r.data.text).toContain("Third page");
    expect(r.ok && r.data.text).not.toContain("[p.2]");
  });
  it("글자 없는 PDF 는 텍스트 층 없음", async () => {
    const r = await safeExtract(safeExtractDeps, { filename: "a.pdf", bytes: await makePdf(["", ""]) });
    expect(r.ok ? "ok" : r.code).toBe("no_text_layer");
  });
  it("깨진 PDF 는 거부, 예외를 던지지 않는다", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.4\nnot really a pdf");
    const r = await safeExtract(safeExtractDeps, { filename: "a.pdf", bytes });
    expect(r.ok).toBe(false);
  });
  it("close 뒤 진행 중이던 읽기는 끝나거나 실패한다(취소 확인)", async () => {
    const opened = await pdfReader.open(await makePdf(["a", "b", "c"]));
    if (opened.kind !== "ok") throw new Error("open failed");
    const pending = opened.doc.readPage(1).then(
      () => "done",
      () => "rejected",
    );
    await opened.doc.close();
    expect(["done", "rejected"]).toContain(await pending);
  });
});
