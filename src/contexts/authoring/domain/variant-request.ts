/** 변형 요청 한 줄: 원 문항과 만들 개수 */
export type VariantRequestItem = { questionId: string; count: number };
/** 원 문항 메타 (읽기 가능 여부·지문형 여부). exam_only 는 보지 않는다 (D-041 Q-19) */
export type SourceQuestionMeta = { id: string; readable: boolean; passage: boolean };

export type VariantRequestErrorCode = "empty" | "count_range" | "total_over" | "duplicate" | "not_readable";

export const MAX_VARIANTS_PER_QUESTION = 5;
export const MAX_VARIANTS_PER_REQUEST = 5;

export type NormalizedVariantRequest = {
  items: { questionId: string; count: number; passage: boolean }[];
  total: number;
  /** 지문형 원 문항이 하나라도 있으면 true — 결과를 공개할 수 없다는 안내용 */
  hasPassage: boolean;
};

export type VariantRequestError = { error: string; code: VariantRequestErrorCode };

/** 반환 Result 의 error 는 한국어 문장, 사유 코드는 code */
export type VariantRequestResult =
  | { ok: true; data: NormalizedVariantRequest }
  | ({ ok: false } & VariantRequestError);

const fail = (code: VariantRequestErrorCode, error: string): VariantRequestResult => ({ ok: false, code, error });

export function validateVariantRequest(
  input: { items: VariantRequestItem[] },
  metas: SourceQuestionMeta[],
): VariantRequestResult {
  if (input.items.length === 0) return fail("empty", "변형을 만들 문항을 골라 주세요");
  const byId = new Map(metas.map((m) => [m.id, m]));
  const seen = new Set<string>();
  let total = 0;
  const items: NormalizedVariantRequest["items"] = [];
  for (const it of input.items) {
    if (seen.has(it.questionId)) return fail("duplicate", "같은 문항을 두 번 고를 수 없어요");
    seen.add(it.questionId);
    if (!Number.isInteger(it.count) || it.count < 1 || it.count > MAX_VARIANTS_PER_QUESTION)
      return fail("count_range", `문항마다 변형은 1~${MAX_VARIANTS_PER_QUESTION}개까지 만들 수 있어요`);
    const meta = byId.get(it.questionId);
    if (!meta || !meta.readable) return fail("not_readable", "볼 수 없는 문항은 변형을 만들 수 없어요");
    total += it.count;
    items.push({ questionId: it.questionId, count: it.count, passage: meta.passage });
  }
  if (total > MAX_VARIANTS_PER_REQUEST)
    return fail("total_over", `한 번에 모두 ${MAX_VARIANTS_PER_REQUEST}개까지만 만들 수 있어요`);
  return { ok: true, data: { items, total, hasPassage: items.some((i) => i.passage) } };
}
