import type { ParsedQuizParams } from "../domain/quiz";

/**
 * 개념 확인 문항(CheckQuestion, questions.kind = 'check') 을 화면에서 다루는 순수 함수들 (D-049, PRD-learning-modes 2절).
 * - 문제 풀기 조립(단원·묶음·무작위): 기본 제외, 주소에 check=1 ("개념 확인 포함" 거름망) 일 때만 포함
 * - 저장함·약한 문항·메모·묶음 문항 표·통계: 포함 + 배지
 * - 저장함 내보내기: 기본 제외, 거름망을 켜거나 직접 고른 문항이면 포함
 */

/** 퀴즈 주소의 "개념 확인 포함" 거름망 이름 (값 "1" 이면 켬) */
export const CHECK_PARAM = "check";

/** 주소 값 → 거름망이 켜졌는가. "1" 만 켬, 그 밖(없음·"0"·배열)은 기본값(제외) */
export function checkParamOn(raw: string | string[] | undefined): boolean {
  return raw === "1";
}

/**
 * 거름망을 조립 범위에 싣는다. 과목·단원·묶음 범위만 includeCheck 를 받는다
 * (세트에는 개념 확인 문항이 없고, ids·이어서 풀기는 받은 그대로라 바꾸지 않는다)
 */
export function withCheckScope(parsed: ParsedQuizParams, raw: string | string[] | undefined): ParsedQuizParams {
  const s = parsed.scope;
  if (!checkParamOn(raw) || !s) return parsed;
  if (s.kind === "subject" || s.kind === "units" || s.kind === "collection") return { ...parsed, scope: { ...s, includeCheck: true } };
  return parsed;
}

/** 시작 화면이 만드는 주소에 거름망을 붙인다 (끄면 아무것도 붙이지 않아 옛 주소와 같다) */
export function checkQuery(include: boolean): string {
  return include ? `&${CHECK_PARAM}=1` : "";
}

/** 집계 행(question_stats) 중 개념 확인 문항 id */
export function checkIdsOf(rows: readonly { questionId: string; kind: "normal" | "check" }[]): string[] {
  return rows.filter((r) => r.kind === "check").map((r) => r.questionId);
}

/** 통계에 들어간 개념 확인 문항 수 (한 번이라도 답을 고른 것) */
export function checkAttemptedCount(rows: readonly { kind: "normal" | "check"; attemptCount: number }[]): number {
  return rows.filter((r) => r.kind === "check" && r.attemptCount > 0).length;
}

/** 배지를 다는가: 개념 확인 문항이면 단다 */
export function showCheckBadge(questionId: string, checkIds: ReadonlySet<string>): boolean {
  return checkIds.has(questionId);
}

/** 저장함 내보내기 대상: 거름망을 켜지 않았으면 개념 확인 문항을 뺀다 (순서 유지) */
export function exportableIds(ids: readonly string[], checkIds: ReadonlySet<string>, includeCheck: boolean): string[] {
  return includeCheck ? [...ids] : ids.filter((id) => !checkIds.has(id));
}
