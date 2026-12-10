/**
 * authoring 전용 OpenAI Responses API 호출 기반.
 * 클라이언트를 지연 생성하고 모든 실패(키 누락·시간 초과·API 오류·거부·비정상 응답)를 예외 없이 Result.err 로 돌려준다.
 */
import OpenAI, { APIConnectionTimeoutError, APIError } from "openai";
import type { ResponseCreateParamsNonStreaming, ResponseFormatTextConfig } from "openai/resources/responses/responses";
import { env, hasOpenAI } from "@/shared/env";
import { err, ok, type Result } from "@/shared/result";
import type { ModelResult, TokenUsage } from "../application/ports";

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
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } | null } | null;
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

/** 서버의 Retry-After(초)를 따르고, 없으면 짧은 백오프. 호출자가 남은 예산과 비교한다 */
function retryWaitMs(e: unknown, attempt: number): number {
  const h = e instanceof APIError ? (e.headers as { get?: (k: string) => string | null } | undefined) : undefined;
  const sec = Number.parseFloat(h?.get?.("retry-after") ?? "");
  return Number.isFinite(sec) && sec >= 0 ? Math.round(sec * 1000) : backoffMs(attempt);
}

/** Retry-After 가 없을 때의 기본 백오프 */
function backoffMs(attempt: number): number {
  return 500 * (attempt + 1);
}

function isRetriable(e: unknown): boolean {
  if (e instanceof APIConnectionTimeoutError) return true;
  if (e instanceof APIError) return typeof e.status !== "number" || e.status === 408 || e.status === 429 || e.status >= 500;
  return false;
}

function formatCaughtError(e: unknown): string {
  if (e instanceof APIConnectionTimeoutError || (e instanceof Error && e.name === "AbortError")) return "OpenAI 응답 시간이 초과되었습니다";
  if (e instanceof APIError) return e.status ? `OpenAI API 오류 (${e.status}): ${e.message}` : `OpenAI API 오류: ${e.message}`;
  if (e instanceof Error) return `OpenAI 호출 실패: ${e.message}`;
  return "OpenAI 호출 중 알 수 없는 오류가 발생했습니다";
}

/** 재시도를 시작하려면 남아 있어야 하는 최소 시간 */
export const MIN_RETRY_MS = 8_000;
/** 첫 시도가 timeout 까지 간 뒤에도 재시도 조건을 맞추기 위한 여유 */
export const RETRY_SLACK_MS = 200;

/**
 * 시도 시간·SDK 재시도 횟수. 예산이 있으면 SDK 재시도(Retry-After 대기가 예산 밖에서 길어질 수 있다)를 끄고
 * 시도 시간을 남은 예산 안으로 줄인다(reserveRetry 면 재시도 최소 시간을 남긴다). 재시도는 callStructuredJson 이 남은 시간을 보고 직접 한다.
 */
export function callOptions(opts: OpenAIAdapterOptions | undefined, budgetMs?: number, reserveRetry = false, attempt = 0): { timeout: number; maxRetries: number } {
  const timeout = opts?.timeoutMs ?? DEFAULT_OPENAI_TIMEOUT_MS;
  if (budgetMs === undefined || !Number.isFinite(budgetMs)) return { timeout, maxRetries: opts?.maxRetries ?? DEFAULT_OPENAI_MAX_RETRIES };
  const budget = Math.max(1, Math.floor(budgetMs));
  // 재시도 1회가 살아 있으려면 첫 시도가 예산을 다 쓰면 안 된다: 재시도 최소 시간을 남겨 둔다
  // 재시도 자리 = 최소 시도 시간 + 재시도 전 백오프(서버 Retry-After 를 모를 때의 기본 대기) + 여유
  // 여유가 없으면 시도가 timeout 까지 간 뒤(경과·오버헤드 몇 ms)의 남은 시간이 최소에 못 미쳐 재시도가 거절된다
  const reserve = MIN_RETRY_MS + backoffMs(attempt) + RETRY_SLACK_MS;
  const first = reserveRetry && budget >= reserve + MIN_RETRY_MS ? budget - reserve : budget;
  const per = Math.min(timeout, first);
  return { timeout: per, maxRetries: 0 };
}

export async function callStructuredJson(params: {
  clientOpts?: OpenAIAdapterOptions;
  model: string;
  input: StructuredMessage[];
  format: ResponseFormatTextConfig;
  normalize?: (parsed: unknown) => unknown;
  /** 이 호출 전체에 쓸 수 있는 시간(재시도 포함). 한 번의 시도 시간을 넘으면 재시도 없이 그 안에서 끝낸다 */
  budgetMs?: number;
}): Promise<ModelResult> {
  const resolved = resolveClient(params.clientOpts);
  if (!resolved.ok) return resolved;

  let res: OpenAIResponseLike;
  const hasBudget = params.budgetMs !== undefined && Number.isFinite(params.budgetMs);
  const deadline = Date.now() + (params.budgetMs ?? 0);
  const maxRetries = params.clientOpts?.maxRetries ?? DEFAULT_OPENAI_MAX_RETRIES;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await resolved.data.responses.create(
        { model: params.model, input: params.input, text: { format: params.format }, store: false },
        callOptions(params.clientOpts, hasBudget ? deadline - Date.now() : undefined, hasBudget && attempt < maxRetries, attempt),
      );
      break;
    } catch (e) {
      // 예산이 있을 때만 직접 재시도한다: 일시 오류이고 남은 시간이 충분할 때 한 번씩
      if (hasBudget && attempt < maxRetries && isRetriable(e)) {
        const wait = retryWaitMs(e, attempt);
        if (deadline - Date.now() - wait >= MIN_RETRY_MS) {
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          continue;
        }
      }
      return err(formatCaughtError(e));
    }
  }

  // 응답을 받은 뒤의 실패는 이미 쓴 토큰을 함께 알린다
  const inputTokens = safeTokens(res.usage?.input_tokens);
  const cachedInputTokens = Math.min(inputTokens, safeTokens(res.usage?.input_tokens_details?.cached_tokens));
  const spent: TokenUsage = { inputTokens, outputTokens: safeTokens(res.usage?.output_tokens), ...(cachedInputTokens > 0 ? { cachedInputTokens } : {}) };
  const fail = (message: string): ModelResult => ({ ok: false, error: message, usage: spent });

  if (res.status === "failed") return fail(res.error?.message ? `모델 응답이 실패했습니다: ${res.error.message}` : "모델 응답이 실패했습니다");
  if (res.status === "incomplete") return fail(res.incomplete_details?.reason ? `모델 응답이 중단되었습니다 (${res.incomplete_details.reason})` : "모델 응답이 완료되지 않았습니다");
  if (res.status === "cancelled") return fail("모델 응답이 취소되었습니다");

  const refusal = findRefusal(res.output);
  if (refusal !== null) return fail(refusal ? `모델이 요청을 거부했습니다: ${refusal}` : "모델이 요청을 거부했습니다");

  const text = typeof res.output_text === "string" ? res.output_text.trim() : "";
  if (!text) return fail("모델이 빈 응답을 반환했습니다");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("모델 응답을 JSON 으로 해석하지 못했습니다");
  }

  return ok({ raw: params.normalize ? params.normalize(parsed) : parsed, usage: spent });
}
