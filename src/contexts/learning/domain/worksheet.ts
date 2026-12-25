/** 문제지 인쇄 (D-052): 문항 목록 상한, 정답표 칸, 단원 제목 표시 위치 같은 순수 규칙 */
export const WORKSHEET_LIMIT = 300;
export const WORKSHEET_MODES = ["questions", "answers", "explanations"] as const;
export type WorksheetMode = (typeof WORKSHEET_MODES)[number];

/** 쿼리 값: 같은 키가 반복되면 Next 가 배열로 준다 */
export type QueryValue = string | string[] | undefined;

/** 반복된 ?mode=a&mode=b 는 첫 값 */
export function parseWorksheetMode(v: QueryValue): WorksheetMode {
  const first = Array.isArray(v) ? v[0] : v;
  return WORKSHEET_MODES.find((m) => m === first) ?? "questions";
}

/** ?units=a,b,c → 중복·빈 값을 뺀 단원 id 목록. 반복된 ?units=a&units=b 는 합친다. 개수는 자르지 않는다 */
export function parseUnitIds(v: QueryValue): string[] {
  const parts = (Array.isArray(v) ? v : v ? [v] : []).flatMap((s) => s.split(","));
  return [...new Set(parts.map((x) => x.trim()).filter(Boolean))];
}

/** 상한을 넘으면 앞에서부터 limit 개만, total 은 원래 개수 */
export function capIds(ids: string[], limit = WORKSHEET_LIMIT): { ids: string[]; total: number; truncated: boolean } {
  return { ids: ids.slice(0, limit), total: ids.length, truncated: ids.length > limit };
}

const CIRCLED = [..."①②③④⑤⑥⑦⑧⑨⑩"];
/** 선지 번호 표시: 1~10 은 ①~⑩, 그 밖은 숫자 그대로 */
export function circled(n: number): string {
  return n >= 1 && n <= CIRCLED.length ? CIRCLED[n - 1] : String(n);
}

/** 정답 ord 목록 → "①③" (오름차순·중복 없이). 비면 "" */
export function circledList(ords: readonly number[]): string {
  return [...new Set(ords)].sort((a, b) => a - b).map(circled).join("");
}

/** 정답표 칸 "1-③", 복수 정답 "3-①③" (정답이 없으면 "1-—"). 번호는 1부터, 칸 순서는 문제 번호 순서 그대로 */
export function answerCells(correct: readonly (readonly number[])[]): string[] {
  return correct.map((c, i) => `${i + 1}-${c.length === 0 ? "—" : circledList(c)}`);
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
