/** 레슨 본문 렌더 계약 (학습 모드 15/19): 그림은 하나도 그려지지 않고(서명 URL 맵 연결 전) 원시 HTML 은 글자로만 남는다 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "@/shared/ui/Markdown";
import { replaceImages } from "../domain/lesson-markdown";

const render = (md: string) => renderToStaticMarkup(createElement(Markdown, { text: replaceImages(md, (alt) => (alt ? `그림: ${alt}` : "그림")) }));
// 레슨 화면과 같은 이중 방어: 렌더러도 서명 URL 맵의 주소만 허락한다
const SIGNED = "https://signed.example.test/a.png?token=a.b-c&x=1";
const gated = (md: string, urls: Record<string, string> = {}) =>
  renderToStaticMarkup(createElement(Markdown, { text: replaceImages(md, (a) => `그림: ${a}`, urls), imageSrc: (src: string) => (Object.values(urls).includes(src) ? src : null) }));

describe("레슨 본문 렌더", () => {
  it.each([
    ["mcq-image 소문자", "![도표](mcq-image:a/b.png)"],
    ["MCQ-IMAGE 대문자", "![도표](MCQ-IMAGE:a/b.png)"],
    ["javascript:", "![x](javascript:alert(1))"],
    ["외부 http(s)", "![x](https://example.com/a.png) ![y](http://example.com/b.png)"],
    ["data:", "![x](data:image/png;base64,AAAA)"],
    ["참조형", "![a][r]\n\n[r]: https://example.com/a.png"],
  ])("%s 그림은 img 로 나오지 않는다", (_n, md) => {
    const out = render(md);
    expect(out).not.toMatch(/<img/i);
    expect(out).not.toMatch(/src=/i);
    expect(out).toContain("그림");
  });

  it("서명 URL 맵에 든 mcq-image 만 img 가 되고 src 는 맵의 값이다", () => {
    const P = "11111111-1111-4111-8111-111111111111/a1.png";
    const md = `![맵에 있음](mcq-image:${P}) ![맵에 없음](mcq-image:${P.replace("a1", "b2")}) ![외부](https://example.com/x.png) ![대문자](MCQ-IMAGE:${P})`;
    const out = renderToStaticMarkup(createElement(Markdown, { text: replaceImages(md, (a) => `그림: ${a}`, { [P]: "https://signed.example.test/a.png?t=1" }) }));
    expect(out.match(/<img/g)).toHaveLength(1);
    expect(out).toContain('src="https://signed.example.test/a.png?t=1"');
    expect(out).not.toContain("example.com");
    expect(out).toContain("그림: 맵에 없음");
  });

  it("줄바꿈이 낀 그림 문법·참조형도 외부 주소 img 가 되지 않는다 (replaceImages 를 거치지 않아도 렌더러가 막는다)", () => {
    for (const md of ["![a\nb](https://evil.test/x.png)", "![a\n](https://evil.test/x.png)", "![a][r]\n\n[r]: https://evil.test/x.png", "![a](https://evil.test/x(1).png)"]) {
      expect(gated(md)).not.toMatch(/<img|evil/);
      // 우회 가정: 변환을 건너뛴 원문을 게이트 렌더러에 그대로 넣어도 외부 src 는 그려지지 않는다
      const raw = renderToStaticMarkup(createElement(Markdown, { text: md, imageSrc: () => null }));
      expect(raw).not.toMatch(/<img/);
    }
  });

  it("서명 URL 이 쿼리(& 등)를 가져도 맵의 주소로 그려진다", () => {
    const P = "11111111-1111-4111-8111-111111111111/a1.png";
    const out = gated(`![맵](mcq-image:${P})`, { [P]: SIGNED });
    expect(out.match(/<img/g)).toHaveLength(1);
    expect(out).toContain("token=a.b-c&amp;x=1");
  });

  it("원시 <img>·<picture>·<svg> 는 요소가 아니라 글자로 남는다", () => {
    const out = render('<img src="https://example.com/a.png" onerror="x()">\n\n<picture><source srcset="a"></picture>\n\n<svg onload="x()"></svg>');
    expect(out).not.toMatch(/<img|<picture|<svg|<source/i);
    expect(out).toContain("&lt;img");
    expect(out).toContain("&lt;svg");
  });
});
