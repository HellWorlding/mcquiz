import { afterEach, describe, expect, it, vi } from "vitest";
import { APIConnectionTimeoutError, APIError } from "openai";
import { VARIANT_PROMPT_VERSION } from "../application/create-variants";
import { callOptions, callStructuredJson, type OpenAIResponsesClient } from "./openai-client";
import { buildGenerationMessages } from "./openai-prompts";

const format = { type: "json_object" } as never;
const okRes = { status: "completed", output_text: "{}", usage: { input_tokens: 1, output_tokens: 1 } };

describe("callOptions", () => {
  it("예산이 없으면 기본값", () => expect(callOptions(undefined)).toEqual({ timeout: 30_000, maxRetries: 1 }));
  it("예산이 있으면 SDK 재시도를 끄고 시도 시간을 예산 안으로", () => {
    expect(callOptions(undefined, 70_000)).toEqual({ timeout: 30_000, maxRetries: 0 });
    expect(callOptions(undefined, 20_000)).toEqual({ timeout: 20_000, maxRetries: 0 });
  });
  it("재시도를 남겨 두면 첫 시도 시간이 재시도 최소 시간만큼 줄어든다", () => {
    expect(callOptions(undefined, 20_000, true)).toEqual({ timeout: 11_300, maxRetries: 0 }); // 20_000 - (최소 8_000 + 백오프 500 + 여유 200)
    expect(callOptions(undefined, 20_000, true, 1)).toEqual({ timeout: 10_800, maxRetries: 0 }); // 두 번째 재시도는 백오프 1_000
    expect(callOptions(undefined, 70_000, true)).toEqual({ timeout: 30_000, maxRetries: 0 });
    expect(callOptions(undefined, 12_000, true)).toEqual({ timeout: 12_000, maxRetries: 0 }); // 재시도 자리가 없으면 전부
  });
  it("옵션 시도 시간을 존중한다", () => expect(callOptions({ timeoutMs: 5_000, maxRetries: 2 }, 15_000)).toEqual({ timeout: 5_000, maxRetries: 0 }));
});

describe("callStructuredJson 예산 재시도", () => {
  const client = (fails: number) => {
    let calls = 0;
    const c: OpenAIResponsesClient = { responses: { create: async () => { if (calls++ < fails) throw new APIConnectionTimeoutError(); return okRes; } } };
    return { c, count: () => calls };
  };
  it("남은 예산이 충분하면 한 번 직접 재시도한다", async () => {
    const { c, count } = client(1);
    const r = await callStructuredJson({ clientOpts: { client: c }, model: "m", input: [], format, budgetMs: 40_000 });
    expect(r.ok).toBe(true);
    expect(count()).toBe(2);
  });
  it("Retry-After 만큼 기다린 뒤 재시도하고, 대기가 예산에 안 들어가면 재시도하지 않는다", async () => {
    const mk = (retryAfter: string) => {
      let calls = 0;
      const c: OpenAIResponsesClient = { responses: { create: async () => { if (calls++ < 1) throw new APIError(429, undefined, "rate", new Headers({ "retry-after": retryAfter })); return okRes; } } };
      return { c, count: () => calls };
    };
    const a = mk("0.05");
    const t0 = Date.now();
    expect((await callStructuredJson({ clientOpts: { client: a.c }, model: "m", input: [], format, budgetMs: 40_000 })).ok).toBe(true);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(45);
    const b = mk("60");
    expect((await callStructuredJson({ clientOpts: { client: b.c }, model: "m", input: [], format, budgetMs: 40_000 })).ok).toBe(false);
    expect(b.count()).toBe(1);
  });
  it("첫 시도에는 재시도 최소 시간을 남긴 시도 시간을 주고, 재시도에는 남은 시간을 준다", async () => {
    const timeouts: (number | undefined)[] = [];
    let calls = 0;
    const c: OpenAIResponsesClient = { responses: { create: async (_b, o) => { timeouts.push(o?.timeout); if (calls++ === 0) throw new APIConnectionTimeoutError(); return okRes; } } };
    const r = await callStructuredJson({ clientOpts: { client: c, timeoutMs: 60_000 }, model: "m", input: [], format, budgetMs: 40_000 });
    expect(r.ok).toBe(true);
    expect(timeouts[0]).toBe(31_300); // 40_000 - (재시도 최소 8_000 + 백오프 500 + 여유 200)
    expect(timeouts[1]).toBeGreaterThan(30_000);
    expect(timeouts[1]).toBeLessThanOrEqual(40_000);
  });
  describe("첫 시도가 실제로 timeout 까지 간 경우", () => {
    afterEach(() => vi.useRealTimers());
    it("경과·오버헤드로 남은 시간이 조금 줄어도 재시도한다", async () => {
      vi.useFakeTimers();
      const timeouts: (number | undefined)[] = [];
      let calls = 0;
      const c: OpenAIResponsesClient = {
        responses: {
          create: async (_b, o) => {
            timeouts.push(o?.timeout);
            if (calls++ === 0) {
              await new Promise((r) => setTimeout(r, (o?.timeout ?? 0) + 50)); // timeout 이 다 지난 뒤 오버헤드 50ms 로 실패
              throw new APIConnectionTimeoutError();
            }
            return okRes;
          },
        },
      };
      const p = callStructuredJson({ clientOpts: { client: c }, model: "m", input: [], format, budgetMs: 40_000 });
      await vi.advanceTimersByTimeAsync(40_000);
      const r = await p;
      expect(r.ok).toBe(true);
      expect(calls).toBe(2);
      expect(timeouts[1]).toBeGreaterThanOrEqual(8_000 - 1);
    });
  });
  it("응답을 받은 뒤의 실패는 쓴 토큰을 함께 돌려준다", async () => {
    const c: OpenAIResponsesClient = { responses: { create: async () => ({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, usage: { input_tokens: 300, output_tokens: 70 } }) } };
    const r = await callStructuredJson({ clientOpts: { client: c }, model: "m", input: [], format, budgetMs: 40_000 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.usage).toEqual({ inputTokens: 300, outputTokens: 70 });
  });
  it("캐시된 입력 토큰(input_tokens_details.cached_tokens)을 사용량에 싣는다(입력을 넘지 않게)", async () => {
    const mk = (cached: number): OpenAIResponsesClient => ({ responses: { create: async () => ({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, usage: { input_tokens: 300, output_tokens: 70, input_tokens_details: { cached_tokens: cached } } }) } });
    const a = await callStructuredJson({ clientOpts: { client: mk(200) }, model: "m", input: [], format, budgetMs: 40_000 });
    expect(!a.ok && a.usage).toEqual({ inputTokens: 300, outputTokens: 70, cachedInputTokens: 200 });
    const b = await callStructuredJson({ clientOpts: { client: mk(9999) }, model: "m", input: [], format, budgetMs: 40_000 });
    expect(!b.ok && b.usage).toEqual({ inputTokens: 300, outputTokens: 70, cachedInputTokens: 300 });
  });
  it("응답을 못 받은 실패에는 사용량이 없다", async () => {
    const { c } = client(5);
    const r = await callStructuredJson({ clientOpts: { client: c }, model: "m", input: [], format, budgetMs: 5_000 });
    expect(!r.ok && r.usage).toBeUndefined();
  });
  it("남은 예산이 적으면 재시도하지 않는다", async () => {
    const { c, count } = client(1);
    const r = await callStructuredJson({ clientOpts: { client: c }, model: "m", input: [], format, budgetMs: 5_000 });
    expect(r.ok).toBe(false);
    expect(count()).toBe(1);
  });
});

describe("프롬프트 버전", () => {
  it("use case 가 보내는 버전을 어댑터 레지스트리가 지원한다", () => {
    const r = buildGenerationMessages({ parent: { prompt: "p", choices: [{ text: "a" }, { text: "b" }], correctIndex: 0, subjectName: "s" }, count: 1, evidence: [], promptVersion: VARIANT_PROMPT_VERSION });
    expect(r.ok).toBe(true);
  });
});
