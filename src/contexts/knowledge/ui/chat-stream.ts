import type { AiQuota } from "../domain/quota";
import type { ChatStreamEvent } from "../application/chat";

type DoneEvent = Extract<ChatStreamEvent, { type: "done" }>;

/** 스트림이 끝난 모양. cut = done 도 error 도 못 받고 끝남 */
export type ChatStreamEnd =
  | { kind: "done"; event: DoneEvent }
  | { kind: "error"; message: string; quota?: AiQuota }
  | { kind: "cut" };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
/** 뒷단 계약의 AiQuota 모양인지 (숫자 세 개). 모양이 다르면 없는 것으로 본다 */
const isQuota = (v: unknown): v is AiQuota => isObj(v) && typeof v.remaining === "number" && typeof v.limit === "number" && typeof v.windowHours === "number";

/** 한 줄을 이벤트로. 빈 줄·깨진 JSON·모양이 다른 줄은 null (건너뛴다) */
export function parseChatLine(line: string): ChatStreamEvent | null {
  if (!line.trim()) return null;
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
  if (v.type === "delta") return typeof v.text === "string" ? { type: "delta", text: v.text } : null;
  // done 은 화면이 quota.remaining·sources 를 바로 그리므로 모양을 검사한다 (빠지면 건너뛰어 cut 으로 끝난다)
  if (v.type === "done") return typeof v.answer === "string" && isQuota(v.quota) && Array.isArray(v.sources) ? (v as DoneEvent) : null;
  if (v.type === "error") {
    // 뒷단 계약: 부분 답을 기록해 횟수가 줄었을 때만 quota 가 실린다
    const message = typeof v.message === "string" ? v.message : "";
    return isQuota(v.quota) ? { type: "error", message, quota: v.quota } : { type: "error", message };
  }
  return null; // 모르는 type 은 무시
}

/**
 * /api/chat 의 ndjson 을 읽는다. delta 마다 onDelta, done/error 를 받으면 그 즉시 reader 를 닫고 돌려준다.
 * 줄이 조각 경계에서 잘려도, 한 조각에 여러 줄이어도, 마지막 줄에 \n 이 없어도 한 번씩만 처리한다.
 * 깨진 줄은 건너뛰고 계속 받는다. 읽기 자체의 예외(중단·네트워크)는 그대로 던진다
 */
export async function readChatStream(reader: ReadableStreamDefaultReader<Uint8Array>, onDelta: (text: string) => void): Promise<ChatStreamEnd> {
  const decoder = new TextDecoder();
  let buf = "";
  const finish = (end: ChatStreamEnd): ChatStreamEnd => {
    void reader.cancel().catch(() => undefined);
    return end;
  };
  for (;;) {
    const { done, value } = await reader.read();
    buf += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = done ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      const e = parseChatLine(line);
      if (!e) continue;
      if (e.type === "delta") onDelta(e.text);
      else if (e.type === "done") return finish({ kind: "done", event: e });
      else if (e.type === "error") return finish(e.quota ? { kind: "error", message: e.message, quota: e.quota } : { kind: "error", message: e.message });
    }
    if (done) return { kind: "cut" };
  }
}
