import { Worker } from "node:worker_threads";

export type WorkerOutcome<T> = { kind: "done"; value: T } | { kind: "timeout" } | { kind: "crash" };

export type WorkerLimits = { maxOldGenerationSizeMb: number; maxYoungGenerationSizeMb: number; stackSizeMb: number };
export const DEFAULT_WORKER_LIMITS: WorkerLimits = { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 };

/**
 * 스크립트(파일 URL, 또는 CommonJS 코드 문자열)를 별도 스레드에서 돌려 첫 메시지를 결과로 받는다.
 * 마감이 지나면 worker.terminate() 로 강제 종료한다 — 동기 CPU 루프 중이어도 끊긴다.
 * 메모리는 resourceLimits 로 제한(JS 힙만. 외부 버퍼는 마감과 입력 상한으로 막는다). 예외를 던지지 않는다.
 * 코드 문자열은 테스트용 고정 값만 넘긴다(사용자 입력을 코드로 쓰지 않는다).
 */
export function runInWorker<T>(
  script: string | URL,
  data: Record<string, unknown>,
  transfer: ArrayBuffer[],
  timeoutMs: number,
  resourceLimits: WorkerLimits = DEFAULT_WORKER_LIMITS,
): Promise<WorkerOutcome<T>> {
  return new Promise((resolve) => {
    let settled = false;
    let worker: Worker | null = null;
    const finish = (outcome: WorkerOutcome<T>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // 정상 종료여도 남은 작업이 없게 확실히 끝낸다
      void worker?.terminate().catch(() => undefined);
      resolve(outcome);
    };
    const timer = setTimeout(() => finish({ kind: "timeout" }), Math.max(0, timeoutMs));
    try {
      worker = new Worker(script, { eval: typeof script === "string", workerData: data, transferList: transfer, resourceLimits });
    } catch {
      finish({ kind: "crash" });
      return;
    }
    worker.once("message", (value: T) => finish({ kind: "done", value }));
    worker.once("error", () => finish({ kind: "crash" }));
    worker.once("exit", () => finish({ kind: "crash" }));
  });
}
