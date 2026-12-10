import { env, hasOpenAI } from "@/shared/env";
import type { ChatModel, ChatModelInput } from "../application/ports";

function toInput({ system, userContext, messages }: ChatModelInput) {
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: userContext },
    ...messages.map((m) => ({ role: m.role, content: m.content })),
  ];
}

async function client() {
  const { default: OpenAI } = await import("openai");
  return new OpenAI({ apiKey: env.openaiApiKey });
}

/** OpenAI Responses API 로 답을 만든다. 키가 없으면 null (챗봇 꺼짐) */
export function openaiChat(): ChatModel | null {
  if (!hasOpenAI()) return null;
  return {
    async complete(input) {
      const res = await (await client()).responses.create({ model: env.openaiModel, input: toInput(input), store: false }, { signal: input.signal });
      return res.output_text ?? "";
    },
    // signal 이 오거나 for await 를 빠져나가면 SDK 가 HTTP 를 끊는다
    async *stream(input) {
      const events = await (await client()).responses.create({ model: env.openaiModel, input: toInput(input), stream: true, store: false }, { signal: input.signal });
      for await (const e of events) {
        if (e.type === "response.output_text.delta") yield e.delta;
        else if (e.type === "error") throw new Error(e.message);
        else if (e.type === "response.failed") throw new Error(e.response.error?.message ?? "응답 생성 실패");
      }
    },
  };
}
