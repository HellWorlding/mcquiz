/**
 * JudgePort 의 OpenAI 어댑터.
 * 1단계: 정답·해설을 제거한 블라인드 프롬프트로 풀이 호출. 2단계: 해설이 있으면 정답 번호·해설을 주고 일치만 확인.
 * 두 결과를 합쳐(토큰 합산) parseJudgeResponse 에 넘길 raw 를 만든다. notes=null 만 생략한다.
 */
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import { err, ok } from "@/shared/result";

import type { JudgePort, TokenUsage } from "../application/ports";
import { callStructuredJson, MIN_RETRY_MS, type OpenAIAdapterOptions } from "./openai-client";
import { buildExplanationMessages, buildJudgeMessages, hasExplanation } from "./openai-prompts";

const addUsage = (a: TokenUsage, b?: TokenUsage): TokenUsage => {
  const cached = (a.cachedInputTokens ?? 0) + (b?.cachedInputTokens ?? 0);
  return { inputTokens: a.inputTokens + (b?.inputTokens ?? 0), outputTokens: a.outputTokens + (b?.outputTokens ?? 0), ...(cached > 0 ? { cachedInputTokens: cached } : {}) };
};

const wireJudgeSchema = z.object({
  solvedIndex: z.number().int(),
  uniqueAnswer: z.boolean(),
  distractorsPlausible: z.boolean(),
  evidenceSupports: z.boolean().nullable(),
  difficultyEstimate: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  passageDependent: z.boolean().nullable(),
  notes: z.string().nullable(),
});
const wireExplanationSchema = z.object({ explanationConsistent: z.boolean() });
const EXPLANATION_FORMAT = zodTextFormat(wireExplanationSchema, "authoring_explanation_check");
const JUDGE_FORMAT = zodTextFormat(wireJudgeSchema, "authoring_judge_verdict");

/** notes 가 null 일 때만 키를 제거한다. evidenceSupports·passageDependent 의 null 은 도메인 의미가 있으므로 반드시 유지한다 */
export function normalizeJudgeWire(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const obj: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  if (obj.notes === null) delete obj.notes;
  return obj;
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function openaiJudge(opts?: OpenAIAdapterOptions): JudgePort {
  return {
    async judge(input) {
      const msgs = buildJudgeMessages(input);
      if (!msgs.ok) return msgs;
      const t0 = Date.now();
      const total = input.timeoutMs;
      // 해설 확인(2단계)까지 해야 하면 2단계 몫 = max(40%, 최소 호출 시간). 1단계에 남는 시간도 최소 호출 시간 미만이면(총 16초 미만) 토큰을 쓰기 전에 멈춘다
      const reserve2 = total === undefined ? 0 : Math.max(Math.floor(total * 0.4), MIN_RETRY_MS);
      if (total !== undefined && hasExplanation(input.item) && total - reserve2 < MIN_RETRY_MS) return err("해설 확인을 시작할 시간이 부족합니다");
      // 예산이 있으면 해설 확인이 필요한 문항은 1단계에 60%, 나머지는 2단계에 쓴다
      const stage1 = total === undefined ? undefined : hasExplanation(input.item) ? total - reserve2 : total;
      // 1단계: 정답·해설을 가린 블라인드 풀이
      const solved = await callStructuredJson({ clientOpts: opts, model: input.model, input: msgs.data, format: JUDGE_FORMAT, normalize: normalizeJudgeWire, budgetMs: stage1 });
      if (!solved.ok) return solved;
      if (!hasExplanation(input.item)) return ok({ raw: { ...asRecord(solved.data.raw), explanationConsistent: true }, usage: solved.data.usage });

      // 2단계: 풀이가 끝난 뒤 정답 번호·해설을 주고 해설 일치만 확인 (블라인드 풀이에는 영향 없음)
      const emsgs = buildExplanationMessages(input);
      if (!emsgs.ok) return emsgs;
      // 남은 예산이 최소 호출 시간 미만이면 시작하지 않는다. 1단계에 쓴 사용량은 실패에도 실어 보낸다
      const remaining = total === undefined ? undefined : total - (Date.now() - t0);
      if (remaining !== undefined && remaining < MIN_RETRY_MS) return { ok: false as const, error: "해설 확인을 시작할 시간이 부족합니다", usage: solved.data.usage };
      const checked = await callStructuredJson({ clientOpts: opts, model: input.model, input: emsgs.data, format: EXPLANATION_FORMAT, budgetMs: remaining });
      if (!checked.ok) return { ok: false as const, error: checked.error, usage: addUsage(solved.data.usage, checked.usage) };
      const consistent = asRecord(checked.data.raw).explanationConsistent;
      return ok({
        raw: { ...asRecord(solved.data.raw), explanationConsistent: consistent },
        usage: addUsage(solved.data.usage, checked.data.usage),
      });
    },
  };
}
