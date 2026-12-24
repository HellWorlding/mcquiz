import { looksLikeJson, parseJsonQuestions } from "./parse-json";
import { mergeAnswerKey, parseQuestionText } from "./parse-text";
import { looksLikeQuestionDoc, parseQuestionDoc, type QuestionDocOptions } from "./question-doc";
import type { ParseResult } from "./types";

/**
 * 형식을 자동 감지해 규칙 파서로 파싱한다 (순수). AI 보조는 application 의 parseWithFallback 이 맡는다.
 * JSON → 문항 마크다운 문서(체크박스 선지 4개 이상 연속, 또는 `###` 제목 영역 안에서 2개 이상, `##` 단원 영역 안에서 `[x]` 가 든 2개 이상 연속, D-023) → 시험지 텍스트 순.
 * 문서의 문항 상한(opts.maxQuestions, 기본 500)을 넘으면 error 가 붙는다.
 */
export function parseRules(text: string, opts: QuestionDocOptions = {}): ParseResult {
  // `[…]`·`{…}` 모양이어도 JSON 으로 읽히지 않으면(예: `[링크]` 로 시작·끝나는 문서) 문서 감지를 다시 해 본다. 아니면 JSON 오류
  if (looksLikeJson(text) && (isJson(text) || !looksLikeQuestionDoc(text))) return parseJsonQuestions(text);
  if (looksLikeQuestionDoc(text)) {
    const r = parseQuestionDoc(text, opts);
    return { questions: r.questions, warnings: r.warnings, format: r.format, ...(r.error ? { error: r.error } : {}) };
  }
  return parseQuestionText(text);
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** 정답지 텍스트를 병합하고 경고를 더한다 */
export function applyAnswerKey(result: ParseResult, answerText: string | null | undefined): ParseResult {
  if (answerText?.trim() && result.questions.length) {
    const m = mergeAnswerKey(result.questions, answerText);
    result.warnings.push(...m.warnings);
    if (m.merged === 0) result.warnings.push("정답지에서 정답을 하나도 찾지 못했습니다. 번호 형식을 확인하세요.");
  }
  return result;
}
