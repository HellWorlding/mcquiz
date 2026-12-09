/**
 * authoring 전용 OpenAI Responses API 호출 기반.
 * 클라이언트를 지연 생성하고 모든 실패(키 누락·시간 초과·API 오류·거부·비정상 응답)를 예외 없이 Result.err 로 돌려준다.
 */
import OpenAI, { APIConnectionTimeoutError, APIError } from "openai";
import type { ResponseCreateParamsNonStreaming, ResponseFormatTextConfig } from "openai/resources/responses/responses";
import { env, hasOpenAI } from "@/shared/env";
import { err, ok, type Result } from "@/shared/result";
import type { ModelCall, TokenUsage } from "../application/ports";

export const DEFAULT_OPENAI_TIMEOUT_MS = 30_000;
export const DEFAULT_OPENAI_MAX_RETRIES = 1;

export type StructuredMessage = { role: "system" | "user"; content: string };

/** OpenAI.responses.create 반환값 중 어댑터가 읽는 최소 모양 (테스트 목과 실 SDK 모두 만족) */
export type OpenAIResponseLike = {
  status?: string;
  output_text?: string;
  output?: ReadonlyArray<unknown>;
  error?: { code?: string; message?: string } | null;
  incomplete_details?: { reason?: string } | null;
  usage?: { input_tokens?: number; output_tokens?: number } | null;
};

/** 실 OpenAI 인스턴스와 단위 테스트 목이 공통으로 만족하는 최소 클라이언트 인터페이스 */
export interface OpenAIResponsesClient {
  responses: {
    create(body: ResponseCreateParamsNonStreaming, options?: { timeout?: number; maxRetries?: number }): Promise<OpenAIResponseLike>;
  };
}

export type OpenAIAdapterOptions = { client?: OpenAIResponsesClient; timeoutMs?: number; maxRetries?: number };

let cached: { apiKey: string; client: OpenAIResponsesClient } | null = null;

function resolveClient(opts?: OpenAIAdapterOptions): Result<OpenAIResponsesClient> {
  if (opts?.client) return ok(opts.client);
  if (!hasOpenAI()) return err("OpenAI API 키가 설정되지 않았습니다");
  if (!cached || cached.apiKey !== env.openaiApiKey) {
    cached = { apiKey: env.openaiApiKey, client: new OpenAI({ apiKey: env.openaiApiKey }) };
  }
  return ok(cached.client);
}

function findRefusal(output: ReadonlyArray<unknown> | undefined): string | null {
  if (!Array.isArray(output)) return null;
  for (const item of output) {
    const content = item && typeof item === "object" ? (item as { content?: unknown }).content : null;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part && typeof part === "object" && (part as { type?: unknown }).type === "refusal") {
        const msg = (part as { refusal?: unknown }).refusal;
        return typeof msg === "string" ? msg.trim() : "";
      }
    }
  }
  return null;
}

const safeTokens = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0);

function formatCaughtError(e: unknown): string {
  if (e instanceof APIConnectionTimeoutError || (e instanceof Error && e.name === "AbortError")) return "OpenAI 응답 시간이 초과되었습니다";
  if (e instanceof APIError) return e.status ? `OpenAI API 오류 (${e.status}): ${e.message}` : `OpenAI API 오류: ${e.message}`;
  if (e instanceof Error) return `OpenAI 호출 실패: ${e.message}`;
  return "OpenAI 호출 중 알 수 없는 오류가 발생했습니다";
}

/** 시도 시간·재시도 횟수. 예산이 있으면 시도 시간을 예산 안으로 줄이고, 예산이 재시도(시도 2번)를 감당 못 하면 재시도하지 않는다 */
export function callOptions(opts: OpenAIAdapterOptions | undefined, budgetMs?: number): { timeout: number; maxRetries: number } {
  const timeout = opts?.timeoutMs ?? DEFAULT_OPENAI_TIMEOUT_MS;
  const retries = opts?.maxRetries ?? DEFAULT_OPENAI_MAX_RETRIES;
  if (budgetMs === undefined || !Number.isFinite(budgetMs)) return { timeout, maxRetries: retries };
  const budget = Math.max(1, Math.floor(budgetMs));
  const per = Math.min(timeout, budget);
  return { timeout: per, maxRetries: budget >= per * (retries + 1) ? retries : 0 };
}

export async function callStructuredJson(params: {
  clientOpts?: OpenAIAdapterOptions;
  model: string;
  input: StructuredMessage[];
  format: ResponseFormatTextConfig;
  normalize?: (parsed: unknown) => unknown;
  /** 이 호출 전체에 쓸 수 있는 시간(재시도 포함). 한 번의 시도 시간을 넘으면 재시도 없이 그 안에서 끝낸다 */
  budgetMs?: number;
}): Promise<Result<ModelCall>> {
  const resolved = resolveClient(params.clientOpts);
  if (!resolved.ok) return resolved;

  let res: OpenAIResponseLike;
  try {
    res = await resolved.data.responses.create(
      { model: params.model, input: params.input, text: { format: params.format }, store: false },
      callOptions(params.clientOpts, params.budgetMs),
    );
  } catch (e) {
    return err(formatCaughtError(e));
  }

  if (res.status === "failed") return err(res.error?.message ? `모델 응답이 실패했습니다: ${res.error.message}` : "모델 응답이 실패했습니다");
  if (res.status === "incomplete") return err(res.incomplete_details?.reason ? `모델 응답이 중단되었습니다 (${res.incomplete_details.reason})` : "모델 응답이 완료되지 않았습니다");
  if (res.status === "cancelled") return err("모델 응답이 취소되었습니다");

  const refusal = findRefusal(res.output);
  if (refusal !== null) return err(refusal ? `모델이 요청을 거부했습니다: ${refusal}` : "모델이 요청을 거부했습니다");

  const text = typeof res.output_text === "string" ? res.output_text.trim() : "";
  if (!text) return err("모델이 빈 응답을 반환했습니다");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return err("모델 응답을 JSON 으로 해석하지 못했습니다");
  }

  const usage: TokenUsage = { inputTokens: safeTokens(res.usage?.input_tokens), outputTokens: safeTokens(res.usage?.output_tokens) };
  return ok({ raw: params.normalize ? params.normalize(parsed) : parsed, usage });
}
