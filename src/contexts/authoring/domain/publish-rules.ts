/** 공개 요청 규칙 (UG5): 지문형 문항이나 원문 인용이 든 세트는 공개 요청을 만들 수 없다. 순수 함수 */

export type PublishCheckItem = { prompt: string; tags?: string[]; sourceQuote?: string | null };
export type PublishBlock = "passage" | "source_quote";
export type PublishCheck = { ok: true } | { ok: false; code: PublishBlock; indexes: number[]; error: string };

/** 지문 블록이 문항 앞에 붙은 모양(assemble.passageBlock: `> **[지문 A]**`) */
const PASSAGE_BLOCK = /^\s*>\s*\*\*\[지문[^\]]*\]\*\*/;
const PASSAGE_TAG = /^#?지문/;

/** 지문형: 지문 블록으로 시작하거나 `지문` 태그가 있다 */
export function isPassageItem(q: PublishCheckItem): boolean {
  return PASSAGE_BLOCK.test(q.prompt) || (q.tags ?? []).some((t) => PASSAGE_TAG.test(t.trim()));
}

/** 원문 인용: 근거 원문 문장(sourceQuote)이 비어 있지 않다 */
export function hasSourceQuote(q: PublishCheckItem): boolean {
  return typeof q.sourceQuote === "string" && q.sourceQuote.trim() !== "";
}

export function checkPublishable(items: PublishCheckItem[]): PublishCheck {
  if (items.length === 0) return { ok: false, code: "passage", indexes: [], error: "문항이 없는 세트는 공개 요청할 수 없습니다" };
  const passage = items.flatMap((q, i) => (isPassageItem(q) ? [i + 1] : []));
  if (passage.length) return { ok: false, code: "passage", indexes: passage, error: `지문형 문항(${passage.map((n) => `#${n}`).join(", ")})이 든 세트는 공개 요청할 수 없습니다` };
  const quote = items.flatMap((q, i) => (hasSourceQuote(q) ? [i + 1] : []));
  if (quote.length) return { ok: false, code: "source_quote", indexes: quote, error: `원문 인용이 든 문항(${quote.map((n) => `#${n}`).join(", ")})이 있는 세트는 공개 요청할 수 없습니다` };
  return { ok: true };
}
