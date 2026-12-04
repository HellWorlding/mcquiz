import "server-only";
import { getLang } from "@/shared/i18n/server";
import { chatStream, parseChatRequest, type ChatStreamEvent } from "../application/chat";
import { sessionKnowledgeDeps } from "./deps";

const encoder = new TextEncoder();
const line = (e: ChatStreamEvent) => encoder.encode(JSON.stringify(e) + "\n");

/**
 * POST /api/chat. 본문은 chatAction 입력과 같다. 응답은 ndjson: delta 줄들 뒤 done 또는 error 한 줄.
 * 세션은 쿠키로(비로그인은 error 이벤트). 클라이언트가 끊으면 제너레이터를 닫아 부분 답을 기록한다
 */
export async function handleChatRequest(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = undefined;
  }
  const parsed = parseChatRequest(body);
  if (!parsed.ok) return Response.json({ type: "error", message: parsed.error } satisfies ChatStreamEvent, { status: 400 });

  const [deps, lang] = await Promise.all([sessionKnowledgeDeps(), getLang()]);
  const events = chatStream(deps, { ...parsed.data, lang });
  let closing: Promise<void> | null = null;
  const close = () => (closing ??= events.return(undefined).then(() => undefined, () => undefined));
  req.signal.addEventListener("abort", () => void close(), { once: true });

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
}
