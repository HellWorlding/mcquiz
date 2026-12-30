import { describe, expect, it } from "vitest";
import { lessonHref, lessonSegment, printHref, summaryUnitHref } from "./address";

const BASE = "/learn/roadmap/ai-data/ai-llm-engineering";

describe("레슨·요약 강 키워드 주소", () => {
  it("레슨: 단원 칸 뒤 lesson/<레슨 칸>, 트랙 query 는 그대로", () => {
    expect(lessonHref(BASE, ["ch06-rag"], { id: "l1", slug: "l01-architecture" })).toBe(`${BASE}/ch06-rag/lesson/l01-architecture`);
    expect(lessonHref(BASE, ["ch06-rag", "u2"], { id: "l1", slug: "l01" }, "?track=t1")).toBe(`${BASE}/ch06-rag/u2/lesson/l01?track=t1`);
  });

  it("키워드가 빈 레슨은 id 칸", () => {
    expect(lessonSegment({ id: "l1", slug: null })).toBe("l1");
    expect(lessonHref(BASE, ["u1"], { id: "l1" })).toBe(`${BASE}/u1/lesson/l1`);
  });

  it("요약 강·인쇄", () => {
    expect(summaryUnitHref("/learn/summary/cs/database-internals", ["ch03-file-formats"])).toBe("/learn/summary/cs/database-internals/ch03-file-formats");
    expect(printHref("/learn/summary/etc/my-notes")).toBe("/learn/summary/etc/my-notes/print");
  });
});
