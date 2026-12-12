import { describe, expect, it } from "vitest";
import { lessonPageCount, lessonPages } from "./lesson-pages";

describe("lessonPages", () => {
  it("## 제목마다 새 쪽이 된다 (제목은 새 쪽에 들어간다)", () => {
    expect(lessonPages("머리말\n\n## 가\n내용 가\n\n## 나\n내용 나")).toEqual(["머리말", "## 가\n내용 가", "## 나\n내용 나"]);
  });
  it("### 이하는 나누지 않는다", () => {
    expect(lessonPages("## 가\n### 소제목\n글")).toEqual(["## 가\n### 소제목\n글"]);
  });
  it("<!-- page --> 에서 끊고 표시 줄은 버린다", () => {
    expect(lessonPages("하나\n<!-- page -->\n둘")).toEqual(["하나", "둘"]);
  });
  it("코드 울타리 안의 ## 와 표시는 해석하지 않는다", () => {
    const body = "## 가\n```md\n## 나\n<!-- page -->\n```\n끝";
    expect(lessonPages(body)).toHaveLength(1);
  });
  it("빈 쪽은 버리고, 본문이 비어도 쪽은 하나", () => {
    expect(lessonPages("<!-- page -->\n\n<!-- page -->\n글")).toEqual(["글"]);
    expect(lessonPages("")).toEqual([""]);
    expect(lessonPageCount("  \n")).toBe(1);
  });
  it("CRLF 도 같다", () => {
    expect(lessonPageCount("## a\r\nx\r\n## b\r\ny")).toBe(2);
  });
});
