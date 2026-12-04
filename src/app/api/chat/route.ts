import { handleChatRequest } from "@/contexts/knowledge/ui/chat-route";

/** 챗봇 답변 스트리밍 (ndjson). 계약은 knowledge 의 ChatStreamEvent */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 답 하나가 매달려도 플랫폼 상한까지 가지 않게 60초에서 끊는다 (/api/mcp 와 같다)
export const maxDuration = 60;
export const POST = handleChatRequest;
