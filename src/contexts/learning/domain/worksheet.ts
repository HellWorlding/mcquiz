/** 문제지 인쇄 (D-052): 문항 목록 상한, 정답표 칸, 단원 제목 표시 위치 같은 순수 규칙 */
export const WORKSHEET_LIMIT = 300;
export const WORKSHEET_MODES = ["questions", "answers", "explanations"] as const;
export type WorksheetMode = (typeof WORKSHEET_MODES)[number];

export function parseWorksheetMode(v: string | undefined): WorksheetMode {
  return WORKSHEET_MODES.find((m) => m === v) ?? "questions";
}

/** ?units=a,b,c → 중복·빈 값을 뺀 단원 id 목록 (200개까지) */
export function parseUnitIds(v: string | undefined): string[] {
  if (!v) return [];
  return [...new Set(v.split(",").map((x) => x.trim()).filter(Boolean))].slice(0, 200);
}

/** 상한을 넘으면 앞에서부터 limit 개만, total 은 원래 개수 */
export function capIds(ids: string[], limit = WORKSHEET_LIMIT): { ids: string[]; total: number; truncated: boolean } {
  return { ids: ids.slice(0, limit), total: ids.length, truncated: ids.length > limit };
}

const CIRCLED = "①②③④⑤⑥⑦⑧⑨";
/** 선지 번호 표시: 1~9 는 ①~⑨, 그 밖은 숫자 그대로 */
export function circled(n: number): string {
  return n >= 1 && n <= CIRCLED.length ? CIRCLED[n - 1] : String(n);
}

/** 정답표 칸 "1-③" (정답이 없으면 "1-—"). 번호는 1부터, 칸 순서는 문제 번호 순서 그대로 */
export function answerCells(correct: (number | null)[]): string[] {
  return correct.map((c, i) => `${i + 1}-${c === null ? "—" : circled(c)}`);
}

/** 단원 제목을 보일 문항: 앞 문항과 단원이 다를 때만(첫 문항 포함, 단원 없는 문항은 제목 없음) */
export function unitHeadingFlags(unitIds: (string | null)[]): boolean[] {
  return unitIds.map((u, i) => u !== null && u !== unitIds[i - 1]);
}

/** 단원 id 목록을 트리 앞위(preorder) 순서 번호로 정렬하는 비교용 맵: 모르는 단원·단원 없음은 맨 뒤 */
export function unitRank(order: string[]): (unitId: string | null) => number {
  const m = new Map(order.map((id, i) => [id, i]));
  return (u) => (u === null ? Number.MAX_SAFE_INTEGER : (m.get(u) ?? Number.MAX_SAFE_INTEGER - 1));
}
