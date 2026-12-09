/**
 * JudgePort 의 OpenAI 어댑터.
 * 정답·해설을 제거한 블라인드 프롬프트로 검증 모델을 호출하고, notes=null 만 생략해 parseJudgeResponse 에 넘긴다.
 */
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import type { JudgePort } from "../application/ports";
import { callStructuredJson, type OpenAIAdapterOptions } from "./openai-client";
import { buildJudgeMessages } from "./openai-prompts";

const wireJudgeSchema = z.object({
  solvedIndex: z.number().int(),
  uniqueAnswer: z.boolean(),
  distractorsPlausible: z.boolean(),
  evidenceSupports: z.boolean().nullable(),
  difficultyEstimate: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  explanationConsistent: z.boolean(),
  passageDependent: z.boolean().nullable(),
  notes: z.string().nullable(),
});
const JUDGE_FORMAT = zodTextFormat(wireJudgeSchema, "authoring_judge_verdict");

/** notes 가 null 일 때만 키를 제거한다. evidenceSupports·passageDependent 의 null 은 도메인 의미가 있으므로 반드시 유지한다 */
export function normalizeJudgeWire(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const obj: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  if (obj.notes === null) delete obj.notes;
  return obj;
}

export function openaiJudge(opts?: OpenAIAdapterOptions): JudgePort {
  return {
    async judge(input) {
      const msgs = buildJudgeMessages(input);
      if (!msgs.ok) return msgs;
      return callStructuredJson({ clientOpts: opts, model: input.model, input: msgs.data, format: JUDGE_FORMAT, normalize: normalizeJudgeWire });
    },
  };
}
