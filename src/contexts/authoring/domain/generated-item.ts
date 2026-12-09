/**
 * 생성 JSON 스키마 (UG16, AU14). 모델은 QuestionDoc 을 직접 쓰지 않고 이 모양의 JSON 만 낸다.
 * 모델 출력은 신뢰하지 않는 입력이다: 여기서는 모양·길이·중복만 보고, 마크다운 안전은 markdown-safety.ts 가 본다.
 */
import { z } from "zod";
import { err, ok, type Result } from "@/shared/result";

export const GENERATED_LIMITS = {
  prompt: 2000,
  choice: 500,
  explanation: 2000,
  hint: 500,
  conceptKey: 100,
  evidenceChunkIds: 20,
  /** 변형 호출이 넘기지 않을 때의 항목 수 (호출자가 값을 넘긴다) */
  defaultItems: 5,
} as const;

const text = (max: number, label: string) =>
  z
    .string({ error: `${label} 은(는) 문자열이어야 합니다` })
    .refine((s) => s.trim().length > 0, { error: `${label} 이(가) 비어 있습니다` })
    .refine((s) => s.length <= max, { error: `${label} 이(가) ${max}자를 넘습니다` })
    .transform((s) => s.trim());

const optText = (max: number, label: string) => text(max, label).optional();

/** 선지 중복 판정용: NFKC + 제로폭 제거 + 공백 압축 + 소문자 */
const dupKey = (s: string) => s.normalize("NFKC").replace(/[\u200B-\u200D\u2060\u00AD\uFEFF]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const choiceSchema = z.object({
  text: text(GENERATED_LIMITS.choice, "선지 본문"),
  explanation: optText(GENERATED_LIMITS.explanation, "선지 해설"),
});

const itemSchema = z
  .object({
    prompt: text(GENERATED_LIMITS.prompt, "질문문"),
    choices: z
      .array(choiceSchema, { error: "choices 는 배열이어야 합니다" })
      .min(4, { error: "선지는 4~5개여야 합니다" })
      .max(5, { error: "선지는 4~5개여야 합니다" }),
    correctIndex: z.number({ error: "correctIndex 는 숫자여야 합니다" }).int({ error: "correctIndex 는 정수여야 합니다" }),
    explanation: optText(GENERATED_LIMITS.explanation, "해설"),
    difficulty: z
      .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)], { error: "difficulty 는 1~4 중 하나여야 합니다" })
      .optional(),
    hint: optText(GENERATED_LIMITS.hint, "힌트"),
    conceptKey: optText(GENERATED_LIMITS.conceptKey, "개념 키"),
    evidenceChunkIds: z
      .array(z.uuid({ error: "근거 조각 id 는 uuid 여야 합니다" }))
      .max(GENERATED_LIMITS.evidenceChunkIds, { error: `근거 조각은 ${GENERATED_LIMITS.evidenceChunkIds}개 이하여야 합니다` })
      // 모델이 만든 id 다: 조회한 근거 집합에 속하는지는 호출측이 확인한다
      .transform((ids) => [...new Set(ids.map((i) => i.toLowerCase()))])
      .optional(),
  })
  .superRefine((it, ctx) => {
    if (it.correctIndex < 0 || it.correctIndex >= it.choices.length) {
      ctx.addIssue({ code: "custom", path: ["correctIndex"], message: `correctIndex ${it.correctIndex} 가 선지 범위(0~${it.choices.length - 1})를 벗어납니다` });
    }
    const seen = new Map<string, number>();
    it.choices.forEach((c, i) => {
      const k = dupKey(c.text);
      const first = seen.get(k);
      if (first !== undefined) ctx.addIssue({ code: "custom", path: ["choices", i, "text"], message: `선지 ${i + 1} 이(가) 선지 ${first + 1} 과(와) 같은 본문입니다` });
      else seen.set(k, i);
    });
  });

const generatedSchema = z.object({ items: z.array(itemSchema, { error: "items 는 배열이어야 합니다" }).min(1, { error: "items 가 비어 있습니다" }) });

export type GeneratedChoice = { text: string; explanation?: string };
export type GeneratedItem = {
  prompt: string;
  choices: GeneratedChoice[];
  /** 0부터 */
  correctIndex: number;
  explanation?: string;
  difficulty?: 1 | 2 | 3 | 4;
  hint?: string;
  conceptKey?: string;
  evidenceChunkIds?: string[];
};

/** "items[2].choices[1].text" 꼴 경로를 사람이 읽는 말로 ("항목 3 > choices[1].text") */
function where(path: PropertyKey[]): string {
  if (path[0] !== "items") return path.map(String).join(".") || "(최상위)";
  if (typeof path[1] !== "number") return "items";
  const rest = path.slice(2).reduce<string>((a, p) => (typeof p === "number" ? `${a}[${p}]` : a ? `${a}.${String(p)}` : String(p)), "");
  return rest ? `항목 ${path[1] + 1} > ${rest}` : `항목 ${path[1] + 1}`;
}

/** 모델이 돌려준 JSON 을 검증한다. 항목은 opts.maxItems(기본 5)개까지. 오류 문장은 어느 항목·필드인지 포함 (최대 3건) */
export function parseGenerated(json: unknown, opts: { maxItems?: number } = {}): Result<GeneratedItem[]> {
  const max = Math.max(1, Math.floor(opts.maxItems ?? GENERATED_LIMITS.defaultItems));
  // 요청한 수보다 많이 오면 앞에서부터 max 개만 본다 (나머지는 버린다)
  const cut =
    json && typeof json === "object" && Array.isArray((json as { items?: unknown }).items)
      ? { ...(json as object), items: (json as { items: unknown[] }).items.slice(0, max) }
      : json;
  const r = generatedSchema.safeParse(cut);
  if (r.success) return ok(r.data.items as GeneratedItem[]);
  const lines = r.error.issues.slice(0, 3).map((i) => `${where(i.path)}: ${i.message}`);
  const more = r.error.issues.length > 3 ? ` (외 ${r.error.issues.length - 3}건)` : "";
  return err(`생성 결과 형식 오류 — ${lines.join("; ")}${more}`);
}
