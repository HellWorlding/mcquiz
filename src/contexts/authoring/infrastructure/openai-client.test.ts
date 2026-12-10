import { describe, expect, it } from "vitest";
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
