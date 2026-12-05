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
    // 뒷단 계약: 사용량을 남긴 뒤의 실패(모델 쪽 실패·마감·끊김)에는 원장 기준 quota 가 실린다. 없으면 화면이 다시 읽는다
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

/** /api/chat 응답을 어떻게 다룰지. refused = 서버의 명시적 거절(4xx), fallback = 서버 액션으로 다시 보낸다 */
export type ChatOpen = { kind: "stream"; reader: ReadableStreamDefaultReader<Uint8Array> } | { kind: "refused"; message: string } | { kind: "fallback" };

/**
 * 처리기가 실제로 내는 거절(잘못된 본문 400·다른 출처 403·너무 큼 413)은 같은 요청을 다시 보내도 거절되므로 그 메시지를 보여 준다 (본문을 못 읽으면 빈 문자열).
 * 200 ndjson 은 스트림, 그 밖(5xx·404·405·429 같은 플랫폼 응답·ndjson 아닌 200·본문 없음)은 대체 경로
 */
const REFUSED_STATUSES = new Set([400, 403, 413]);
export async function classifyChatResponse(res: Response): Promise<ChatOpen> {
  if (REFUSED_STATUSES.has(res.status)) {
    let message = "";
    try {
      const v: unknown = await res.json();
      if (isObj(v) && typeof v.message === "string") message = v.message;
    } catch {
      // 본문이 JSON 이 아니면 메시지 없이
    }
    return { kind: "refused", message };
  }
  if (res.ok && res.body && (res.headers.get("content-type") ?? "").includes("ndjson")) return { kind: "stream", reader: res.body.getReader() };
  return { kind: "fallback" };
}

/**
 * 화면의 요청 순번 (useRef 와 같은 모양). 질문을 보낼 때마다 하나 올리고, 남은 횟수를 바꾸는 결과(done·error·대체 경로·재조회)는
 * 그 결과를 부른 요청의 순번이 아직 최신일 때만 반영한다 → 늦게 도착한 재조회가 더 새 요청의 값을 덮지 않는다
 */
export type RequestSeq = { current: number };
export function nextRequestSeq(r: RequestSeq): number {
  r.current += 1;
  return r.current;
}
export function isLatestRequest(r: RequestSeq, seq: number): boolean {
  return r.current === seq;
}
