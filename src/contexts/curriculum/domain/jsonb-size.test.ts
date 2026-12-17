import { describe, expect, it } from "vitest";
import { jsonbTextBytes } from "./jsonb-size";

/** 기대 문자열은 Postgres 의 '...'::jsonb::text 출력 모양 (콜론·쉼표 뒤 공백) */
const pg = (s: string) => new TextEncoder().encode(s).length;
describe("jsonbTextBytes", () => {
  it("jsonb 텍스트 형식과 같은 크기 (공백 포함, 한글은 3바이트)", () => {
    expect(jsonbTextBytes({ a: 1, b: [1, 2], c: { d: null } })).toBe(pg('{"a": 1, "b": [1, 2], "c": {"d": null}}'));
    expect(jsonbTextBytes({ keywords: [{ term: "가나", star: true }], wrap_up: null })).toBe(pg('{"keywords": [{"term": "가나", "star": true}], "wrap_up": null}'));
    expect(jsonbTextBytes({})).toBe(2);
    expect(jsonbTextBytes([])).toBe(2);
    expect(jsonbTextBytes('따옴표 " 와 \\')).toBe(pg('"따옴표 \\" 와 \\\\"'));
  });
  it("undefined 값은 건너뛴다", () => {
    expect(jsonbTextBytes({ a: 1, b: undefined })).toBe(pg('{"a": 1}'));
  });
});
