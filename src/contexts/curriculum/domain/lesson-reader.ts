/** 레슨 책 보기 화면용 순수 함수 */

/** 쪽 번호를 1..pageCount 안으로 (정수가 아니면 1) */
export function clampPage(n: number, pageCount: number): number {
  const max = Math.max(Math.trunc(pageCount) || 1, 1);
  return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 1), max) : 1;
}

/** 키보드 단축키를 무시할 곳인가: 글 입력칸·선택 상자·열린 대화 상자 안 */
export function isEditingTarget(target: EventTarget | null): boolean {
  const el = target as { closest?: (s: string) => unknown } | null;
  return !!el?.closest?.("input, textarea, select, [contenteditable=true], [role=dialog]");
}
