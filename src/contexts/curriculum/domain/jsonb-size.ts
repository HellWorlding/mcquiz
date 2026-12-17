/**
 * Postgres jsonb 의 텍스트 표현(body::text) 바이트 수. JSON.stringify 와 달리 콜론·쉼표 뒤에 공백이 붙는다 (`{"a": 1, "b": [1, 2]}`).
 * 요약 행의 크기 제약(octet_length(body::text) <= 200KB)과 같은 기준으로 저장 전에 미리 잰다 (순수).
 */
const enc = new TextEncoder();
const bytes = (s: string): number => enc.encode(s).length;

export function jsonbTextBytes(v: unknown): number {
  if (v === null || v === undefined) return 4; // null
  if (typeof v === "string") return bytes(JSON.stringify(v));
  if (typeof v === "number" || typeof v === "boolean") return bytes(JSON.stringify(v));
  if (Array.isArray(v)) {
    if (!v.length) return 2;
    return 2 + v.reduce<number>((n, x) => n + jsonbTextBytes(x), 0) + 2 * (v.length - 1);
  }
  const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
  if (!entries.length) return 2;
  // {"k": v, "k2": v2}: 키와 값 사이 ": "(2), 항목 사이 ", "(2)
  return 2 + entries.reduce((n, [k, x]) => n + bytes(JSON.stringify(k)) + 2 + jsonbTextBytes(x), 0) + 2 * (entries.length - 1);
}
