import type { ChatLang } from "../domain/chat";
import { chatStream, parseChatRequest, type ChatStreamEvent } from "../application/chat";
import type { KnowledgeDeps } from "../application/ports";

export type ChatHandlerEnv = {
  deps: () => Promise<KnowledgeDeps>;
  lang: () => Promise<ChatLang>;
  /** 응답이 끝난 뒤까지 함수를 붙잡을 일 (Next 의 after) */
  after: (task: () => Promise<unknown>) => void;
  deadlineMs?: number;
};

const encoder = new TextEncoder();
const line = (e: ChatStreamEvent) => encoder.encode(JSON.stringify(e) + "\n");
const fail = (status: number, message: string) => Response.json({ type: "error", message } satisfies ChatStreamEvent, { status });

/**
 * Origin 이 있으면 그 호스트가 요청받은 호스트와 같아야 한다 (서버 액션과 같은 기준: x-forwarded-host, 없으면 host).
 * req.url 의 호스트는 개발 서버에서 localhost 로 바뀌어 들어올 수 있어 헤더를 먼저 본다. Origin 이 없으면 통과
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  const expected = req.headers.get("x-forwarded-host")?.split(",")[0].trim() || req.headers.get("host") || new URL(req.url).host;
  return host === expected;
}

/**
 * POST /api/chat 처리기. 본문은 chatAction 입력과 같다. 응답은 ndjson: delta 줄들 뒤 done 또는 error 한 줄.
 * 다른 출처(Origin)는 403, 잘못된 본문은 400 (JSON 한 개). 클라이언트가 끊으면 모델을 끊고 부분 답을 기록하며,
 * 그 기록이 끝날 때까지 after 로 함수를 붙잡는다
 */
export function makeChatHandler(env: ChatHandlerEnv): (req: Request) => Promise<Response> {
  return async (req) => {
    if (!sameOrigin(req)) return fail(403, "허용되지 않은 출처입니다.");
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      body = undefined;
    }
    const parsed = parseChatRequest(body);
    if (!parsed.ok) return fail(400, parsed.error);

    const [deps, lang] = await Promise.all([env.deps(), env.lang()]);
    const events = chatStream(deps, { ...parsed.data, lang }, { signal: req.signal, deadlineMs: env.deadlineMs });
    let closing: Promise<void> | null = null;
    // return() 은 모델을 바로 끊고, 부분 답 기록이 끝난 뒤에 풀린다
    const close = () => (closing ??= events.return(undefined).then(() => undefined, () => undefined));
    env.after(close);

    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        let e: ChatStreamEvent | null;
        try {
          const r = await events.next();
          e = r.done ? null : r.value;
        } catch (x) {
          // chatStream 은 던지지 않지만, 혹시 모를 예외도 error 한 줄로 끝낸다
          e = { type: "error", message: x instanceof Error ? x.message : String(x) };
        }
        if (cancelled) return; // 기다리는 사이 클라이언트가 끊었다
        if (e) controller.enqueue(line(e));
        if (!e || e.type !== "delta") {
          controller.close();
          void close(); // 제너레이터 정리 (기록은 이미 끝났다)
        }
      },
      cancel: () => {
        cancelled = true;
        return close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
  };
}
