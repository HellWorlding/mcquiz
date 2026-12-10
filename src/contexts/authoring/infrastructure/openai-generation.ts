/**
 * GenerationPort 의 OpenAI 어댑터.
 * Structured Outputs(strict JSON schema) 로 변형 문항을 받고, null 선택 필드를 생략 정규화해 도메인 검증(parseGenerated)에 넘긴다.
 */
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import type { GenerationPort } from "../application/ports";
import { callStructuredJson, type OpenAIAdapterOptions } from "./openai-client";
import { buildGenerationMessages } from "./openai-prompts";

const wireChoiceSchema = z.object({ text: z.string(), explanation: z.string().nullable() });
const wireItemSchema = z.object({
  prompt: z.string(),
  choices: z.array(wireChoiceSchema),
  correctIndex: z.number().int(),
  explanation: z.string().nullable(),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullable(),
  hint: z.string().nullable(),
  conceptKey: z.string().nullable(),
  evidenceChunkIds: z.array(z.string()).nullable(),
});
const GENERATION_FORMAT = zodTextFormat(z.object({ items: z.array(wireItemSchema) }), "authoring_generated_variants");
const NULLABLE_KEYS = ["explanation", "difficulty", "hint", "conceptKey", "evidenceChunkIds"] as const;

/** strict 스키마 때문에 null 로 내려온 선택 필드만 키를 제거한다. null 이 아닌 비정상 값은 도메인 검증이 잡도록 그대로 둔다 */
export function normalizeGeneratedWire(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.items)) return raw;
  return {
    ...obj,
    items: obj.items.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const copy: Record<string, unknown> = { ...(item as Record<string, unknown>) };
      for (const k of NULLABLE_KEYS) if (copy[k] === null) delete copy[k];
      if (Array.isArray(copy.choices)) {
        copy.choices = copy.choices.map((c) => {
          if (!c || typeof c !== "object" || Array.isArray(c)) return c;
          const cc: Record<string, unknown> = { ...(c as Record<string, unknown>) };
          if (cc.explanation === null) delete cc.explanation;
          return cc;
        });
      }
      return copy;
    }),
  };
}

export function openaiGeneration(opts?: OpenAIAdapterOptions): GenerationPort {
  return {
    async generateVariants(input) {
      const msgs = buildGenerationMessages(input);
      if (!msgs.ok) return msgs;
      return callStructuredJson({ clientOpts: opts, model: input.model, input: msgs.data, format: GENERATION_FORMAT, normalize: normalizeGeneratedWire, budgetMs: input.timeoutMs });
    },
  };
}
