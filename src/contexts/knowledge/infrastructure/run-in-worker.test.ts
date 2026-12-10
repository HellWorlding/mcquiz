import { describe, expect, it } from "vitest";
import { runInWorker } from "./run-in-worker";

describe("runInWorker", () => {
  it("결과 메시지를 돌려준다", async () => {
    const r = await runInWorker<number>(`require("node:worker_threads").parentPort.postMessage(40 + 2)`, {}, [], 5000);
    expect(r).toEqual({ kind: "done", value: 42 });
  });
  it("무한 루프(동기 CPU)도 마감에 강제 종료한다", async () => {
    const t = Date.now();
    const r = await runInWorker(`while (true) {}`, {}, [], 200);
    expect(r).toEqual({ kind: "timeout" });
    expect(Date.now() - t).toBeLessThan(3000);
  });
  it("무한 루프를 돌리던 워커가 정말 끝난다(메인 이벤트 루프가 계속 돈다)", async () => {
    await runInWorker(`while (true) {}`, {}, [], 100);
    const tick = await new Promise<string>((res) => setTimeout(() => res("tick"), 50));
    expect(tick).toBe("tick");
  });
  it("워커 안의 예외는 crash", async () => {
    expect(await runInWorker(`throw new Error("x")`, {}, [], 5000)).toEqual({ kind: "crash" });
  });
  it("메모리 상한을 넘으면 crash 로 끝난다", async () => {
    const r = await runInWorker(`const a = []; while (true) a.push(new Array(1e6).fill(1))`, {}, [], 20_000, {
      maxOldGenerationSizeMb: 64,
      maxYoungGenerationSizeMb: 16,
      stackSizeMb: 4,
    });
    expect(r.kind).toBe("crash");
  });
});
