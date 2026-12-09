import { describe, expect, it } from "vitest";
import { maskSensitive, maskNotice, MASK_TOKENS } from "./masking";

const SAMPLES: Record<string, [string, keyof ReturnType<typeof maskSensitive>["counts"]]> = {
  rrn: ["900101-1234567", "rrn"],
  rrnPlain: ["9001012345678", "rrn"],
  phone: ["010-1234-5678", "phone"],
  phonePlain: ["01012345678", "phone"],
  phoneIntl: ["+82 10-1234-5678", "phone"],
  landline: ["02-123-4567", "phone"],
  email: ["hong.gildong+x@example.co.kr", "email"],
  card: ["4111-1111-1111-1111", "card"],
  cardPlain: ["4111111111111111", "card"],
  account: ["110-123-456789", "account"],
  openai: ["sk-proj-abcdefghijklmnopqrstuvwx", "secret"],
  github: ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", "secret"],
  aws: ["AKIAABCDEFGHIJKLMNOP", "secret"],
  jwt: ["eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.abcdefghijkl", "secret"],
  bearer: ["abcdefghijklmnopqrstuvwxyz012345", "secret"],
};

describe("maskSensitive (UG14)", () => {
  for (const [name, [raw, kind]] of Object.entries(SAMPLES)) {
    it(`${name}: 치환하고 종류별로 센다, 원값이 남지 않는다`, () => {
      const r = maskSensitive(`앞 ${name === "bearer" ? "Bearer " : ""}${raw} 뒤`);
      expect(r.text).toBe(`앞 ${name === "bearer" ? "Bearer " : ""}${MASK_TOKENS[kind]} 뒤`);
      expect(r.counts[kind]).toBe(1);
      expect(r.total).toBe(1);
      expect(r.text).not.toContain(raw);
    });
  }

  it("여러 종류가 섞여도 각각 센다", () => {
    const r = maskSensitive("a@b.com, 010-1111-2222, 010-3333-4444, 900101-1234567");
    expect(r.counts).toMatchObject({ email: 1, phone: 2, rrn: 1 });
    expect(r.total).toBe(4);
    expect(r.text).not.toMatch(/\d{4}/);
  });

  it("오탐 허용: 날짜·연도·문항 번호·점수 같은 숫자는 남는다", () => {
    const safe = [
      "2026-12-10에 시행", "2026년 12월 10일", "문항 12-3번", "제 1-2-3 항", "정답은 3번",
      "1,234,567원", "1234567", "3.141592", "시험 2026.12.10 14:30", "페이지 120-135", "1234-5678",
      "학번 20260101", "IP 192.168.0.1",
    ];
    for (const s of safe) {
      const r = maskSensitive(s);
      expect(r.text, s).toBe(s);
      expect(r.total, s).toBe(0);
    }
  });

  it("Luhn 이 틀린 16자리 연속 숫자는 카드로 보지 않는다", () => {
    expect(maskSensitive("4111111111111112").total).toBe(0);
  });

  it("치환본에 다시 적용해도 그대로이고 개수는 0", () => {
    const once = maskSensitive("x@y.com 010-1234-5678 110-123-456789");
    const twice = maskSensitive(once.text);
    expect(twice.text).toBe(once.text);
    expect(twice.total).toBe(0);
  });

  it("빈 글·민감정보 없는 글", () => {
    expect(maskSensitive("")).toEqual({ text: "", counts: { secret: 0, email: 0, rrn: 0, card: 0, phone: 0, account: 0 }, total: 0 });
  });

  it("안내 문장은 개수만 담는다", () => {
    expect(maskNotice(0)).toBeNull();
    expect(maskNotice(3)).toBe("개인정보처럼 보이는 3곳을 가렸어요.");
  });
});
