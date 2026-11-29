/** 공용 마크다운 렌더러의 XSS 회귀 테스트 (서버 렌더 결과 HTML 로 확인) */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";
import MarkdownMath from "./MarkdownMath";

const html = (text: string, inline = false) => renderToStaticMarkup(createElement(Markdown, { text, inline }));
const mathHtml = (text: string, inline = false) => renderToStaticMarkup(createElement(MarkdownMath, { text, inline }));

describe("Markdown XSS", () => {
  it("javascript: 링크는 href 를 남기지 않는다", () => {
    const out = html("[x](javascript:alert(1))");
    expect(out).not.toMatch(/javascript:/i);
    // 지금 렌더러는 href="" 로 비운다 (href 속성이 위험한 값을 갖지 않으면 된다)
    expect(out).not.toMatch(/href="(?!https?:)[^"]+"/);
    expect(out).toContain(">x<");
  });

  it("data: 그림 주소는 img src 로 나가지 않는다", () => {
    const out = html("![](data:text/html,<script>alert(1)</script>)");
    expect(out).not.toMatch(/src="data:/i);
    expect(out).not.toMatch(/<script/i);
  });

  it("raw HTML(img onerror, script) 은 요소가 아니라 글자로 남는다", () => {
    const out = html('<img src=x onerror=alert(1)> 그리고 <script>alert(2)</script>');
    expect(out).not.toMatch(/<img/i);
    expect(out).not.toMatch(/<script/i);
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(out).toContain("&lt;script&gt;");
  });

  it("inline(선지) 모드는 링크를 만들지 않는다", () => {
    const out = html("[여기](https://example.com) 와 <https://example.com/b>", true);
    expect(out).not.toMatch(/<a[\s>]/);
    expect(out).toContain("여기");
  });

  it("block 모드의 일반 링크는 새 창 + noopener", () => {
    const out = html("[여기](https://example.com)");
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it("수식 안의 \\href{javascript:…} 는 링크를 만들지 않는다", () => {
    for (const inline of [false, true]) {
      const out = mathHtml("$$\\href{javascript:alert(1)}{x}$$", inline);
      expect(out).not.toMatch(/<a[\s>]/);
      expect(out).not.toMatch(/href="javascript:/i);
    }
  });

  it("plain 은 마크다운 기호를 해석하지 않는다", () => {
    const out = renderToStaticMarkup(createElement(Markdown, { text: "2*3*4 = 24\n# 제목 아님\n    들여쓴 줄", format: "plain" }));
    expect(out).not.toMatch(/<(em|h1|pre)[\s>]/);
    expect(out).toContain("2*3*4 = 24");
  });
});
