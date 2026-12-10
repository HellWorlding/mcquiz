import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "@/shared/env";
import { openaiChat } from "./openai-chat";

const createMock = vi.fn();

vi.mock("openai", () => ({
  default: class MockOpenAI {
    responses = { create: createMock };
  },
}));

const sampleInput = {
  system: "시스템 안내",
  userContext: "참고 자료",
  messages: [{ role: "user" as const, content: "질문입니다" }],
};

describe("openaiChat", () => {
  const prevKey = env.openaiApiKey;

  beforeEach(() => {
    createMock.mockReset();
    env.openaiApiKey = "sk-test-dummy";
  });

  afterEach(() => {
    env.openaiApiKey = prevKey;
  });

  it("API 키가 없으면 null 을 돌려준다", () => {
    env.openaiApiKey = "";
    expect(openaiChat()).toBeNull();
  });

  it("complete 요청에 store: false 가 포함된다", async () => {
    createMock.mockResolvedValue({ output_text: "답변" });
    const chat = openaiChat();
    expect(chat).not.toBeNull();
    const out = await chat!.complete(sampleInput);
    expect(out).toBe("답변");
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][0]).toMatchObject({ store: false });
  });

  it("stream 요청에도 store: false 와 stream: true 가 포함된다", async () => {
    async function* fakeEvents() {
      yield { type: "response.output_text.delta", delta: "안녕" };
      yield { type: "response.output_text.delta", delta: "하세요" };
    }
    createMock.mockResolvedValue(fakeEvents());
    const chat = openaiChat();
    expect(chat).not.toBeNull();
    const chunks: string[] = [];
    for await (const c of chat!.stream!(sampleInput)) chunks.push(c);
    expect(chunks.join("")).toBe("안녕하세요");
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][0]).toMatchObject({ stream: true, store: false });
  });
});
