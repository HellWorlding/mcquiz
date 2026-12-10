import { describe, expect, it } from "vitest";
import { checkPublishable, hasSourceQuote, isPassageItem } from "./publish-rules";

describe("공개 요청 규칙 (UG5)", () => {
  it("일반 문항만 있으면 통과", () => {
    expect(checkPublishable([{ prompt: "수도는?", tags: ["변형"] }])).toEqual({ ok: true });
  });
  it("지문 블록 또는 지문 태그면 지문형", () => {
    expect(isPassageItem({ prompt: "> **[지문 A]**\n>\n> 글\n\n물음" })).toBe(true);
    expect(isPassageItem({ prompt: "물음", tags: ["지문A"] })).toBe(true);
    expect(isPassageItem({ prompt: "물음", tags: ["#지문"] })).toBe(true);
    expect(isPassageItem({ prompt: "인용 > 지문 설명", tags: [] })).toBe(false);
  });
  it("지문형이 하나라도 있으면 거부하고 번호를 알린다", () => {
    const r = checkPublishable([{ prompt: "a" }, { prompt: "b", tags: ["지문B"] }]);
    expect(r).toMatchObject({ ok: false, code: "passage", indexes: [2] });
  });
  it("원문 인용이 있으면 거부", () => {
    expect(hasSourceQuote({ prompt: "a", sourceQuote: "  " })).toBe(false);
    expect(checkPublishable([{ prompt: "a", sourceQuote: "원문 문장" }])).toMatchObject({ ok: false, code: "source_quote", indexes: [1] });
  });
  it("빈 세트는 거부", () => {
    expect(checkPublishable([]).ok).toBe(false);
  });
});
