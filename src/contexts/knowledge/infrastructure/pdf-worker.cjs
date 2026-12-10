/* eslint-disable @typescript-eslint/no-require-imports -- 워커는 CommonJS 파일이다 */
// 쪽 수·쪽당 누적 글자 상한은 쪽마다 확인해 일찍 멈춘다. 결과 하나를 메시지로 보낸다. (safe-extract-adapters.ts 가 띄운다)
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  const { PDFParse } = require("pdf-parse");
  const { bytes, maxPages, maxChars } = workerData;
  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  let result = { kind: "broken" };
  try {
    let total;
    try {
      total = (await parser.getInfo()).total;
    } catch (e) {
      result = { kind: e && e.name === "PasswordException" ? "encrypted" : "broken" };
      return;
    }
    if (total > maxPages) { result = { kind: "too_many_pages", pages: total }; return; }
    const parts = [];
    let sum = 0;
    for (let n = 1; n <= total; n++) {
      const r = await parser.getText({ partial: [n] });
      const t = String((r.pages && r.pages.length ? r.pages[0].text : r.text) || "").trim();
      sum += t.length;
      if (sum > maxChars) { result = { kind: "too_many_chars" }; return; }
      parts.push(t);
    }
    result = { kind: "ok", pages: total, parts };
  } catch (e) {
    result = { kind: "broken" };
  } finally {
    await parser.destroy().catch(() => {});
    parentPort.postMessage(result);
  }
})();
