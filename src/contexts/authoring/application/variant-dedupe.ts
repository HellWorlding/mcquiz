/**
 * 변형 중복 판정 (UG31). 원 문항과 질문문이 같거나 정답 선지 본문이 같으면 탈락, 같은 과목 안 같은 질문문도 탈락.
 * catalog 의 normalizePrompt 를 재사용하므로 application 계층에 둔다 (domain 은 다른 컨텍스트를 import 할 수 없다).
 */
import { normalizePrompt } from "@/contexts/catalog";

export type DedupeSide = { prompt: string; correctChoiceText: string };
export type DuplicateCode = "same_prompt_as_parent" | "same_answer_as_parent" | "same_prompt_in_subject";
export type DuplicateResult = { duplicate: false } | { duplicate: true; code: DuplicateCode };

const squash = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\u2060\u00AD\uFEFF]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** 질문문 키: 공백 압축 뒤 catalog 정규화(공백 제거·소문자) */
const norm = (s: string) => normalizePrompt(squash(s));
/** 정답 선지 본문 키: 공백은 압축만 한다 (단어 경계 유지: "everyday" ≠ "every day"). generated-item 의 선지 중복 키와 같은 방식 */
const choiceKey = squash;

export function isDuplicateVariant(candidate: DedupeSide, parent: DedupeSide, existing: { prompt: string }[]): DuplicateResult {
  const p = norm(candidate.prompt);
  if (p === norm(parent.prompt)) return { duplicate: true, code: "same_prompt_as_parent" };
  if (choiceKey(candidate.correctChoiceText) === choiceKey(parent.correctChoiceText)) return { duplicate: true, code: "same_answer_as_parent" };
  if (existing.some((e) => norm(e.prompt) === p)) return { duplicate: true, code: "same_prompt_in_subject" };
  return { duplicate: false };
}
