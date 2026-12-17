import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "./Markdown";

const html = (text: string, inline = false) => renderToStaticMarkup(createElement(Markdown, { text, inline }));

describe("Markdown — 허용 인라인 HTML", () => {
  it("<u>·<mark>·<sub>·<sup> 는 요소로, 속성·다른 태그는 글자로", () => {
    const out = html("학생(<u>학번</u>, <mark>이름</mark>, x<sub>i</sub><sup>2</sup>) <b>굵게</b> <u class=\"x\">a</u>");
    expect(out).toContain("<u>학번</u>");
    expect(out).toContain("<mark>이름</mark>");
    expect(out).toContain("<sub>i</sub><sup>2</sup>");
    expect(out).toContain("&lt;b&gt;굵게&lt;/b&gt;");
    expect(out).toContain("&lt;u class=&quot;x&quot;&gt;a&lt;/u&gt;");
    expect(out).not.toContain("<b>");
  });
  it("선지(inline) 안과 표 칸 안에서도 된다", () => {
    expect(html("<u>학번</u> 정답", true)).toContain("<u>학번</u>");
    expect(html("| <u>학번</u> | 이름 |\n|---|---|\n| 1 | 김 |")).toMatch(/<th>.*<u>학번<\/u>.*<\/th>/);
  });
  it("표 칸의 <br> 은 줄바꿈으로, 강조·밑줄과 함께 써도 된다", () => {
    const out = html("| 구분 | 내용 |\n|---|---|\n| **가** | <ins>하나</ins><br>• 둘<br/>셋 |");
    expect(out).toMatch(/<ins>하나<\/ins><br\/>\s*• 둘<br\/>\s*셋/);
    expect(out).not.toContain("&lt;br");
  });
  it("javascript: 링크는 a 를 만들지 않는다", () => {
    const out = html("[x](javascript:alert(1)) [ok](https://example.com)");
    expect(out).not.toMatch(/<a[^>]*href=""/);
    expect(out).toContain('href="https://example.com"');
  });
});
