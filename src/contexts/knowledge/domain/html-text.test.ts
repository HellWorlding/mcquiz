import { describe, expect, it } from "vitest";
import { htmlToText } from "./chunk";
import { htmlToTextLinear } from "./html-text";

describe("htmlToTextLinear 내용", () => {
  it("관리자용 htmlToText 와 같은 결과(대표 문서)", () => {
    const html = `<!DOCTYPE html><html><head><style>p{}</style><script>var a="<p>";</script></head><body>
<nav>메뉴</nav><h1>제목 <b>굵게</b></h1><p>본문 &amp; &lt;b&gt; &#44032;</p><ul><li>하나</li><li>둘</li></ul>
<pre>코드  줄</pre><table><tr><td>a</td><td>b</td></tr></table><br/>끝<!-- 주석 --><footer>바닥</footer></body></html>`;
    expect(htmlToTextLinear(html)).toBe(htmlToText(html));
  });
  it("script 는 대소문자·속성이 달라도 닫는 태그까지 통째로 버린다", () => {
    expect(htmlToTextLinear('a<SCRIPT type="x">alert("</p>")</ScRiPt>b')).toBe("ab");
  });
  it("닫히지 않은 script·주석은 나머지를 버린다", () => {
    expect(htmlToTextLinear("앞<script>evil")).toBe("앞");
    expect(htmlToTextLinear("앞<!-- 열린 주석")).toBe("앞");
  });
  it("태그가 아닌 < 와 닫히지 않은 태그는 글로 남는다", () => {
    expect(htmlToTextLinear("a < b <3 c")).toBe("a < b <3 c");
    expect(htmlToTextLinear("앞<div 끝")).toBe("앞<div 끝");
  });
  it("엔티티: 잘못된 코드 포인트는 지운다", () => {
    expect(htmlToTextLinear("a&#xD800;b&#0;c&#x1F600;&nbsp;d")).toBe("abc😀 d");
  });
});

describe("htmlToTextLinear 최악 입력 (4백만 자) 1초 이내", () => {
  // 업로드 상한(D-047 4MB) 기준. 상한 상수에 묶지 않고 고정 크기로 잰다
  const N = 4_000_000;
  const cases: [string, string][] = [
    ["닫히지 않은 <script 반복", "<script "],
    ["닫히지 않은 <a 반복", "<a"],
    ["닫히지 않은 주석 반복", "<!--"],
    ["제목 열기 반복", "<h1>"],
    ["닫는 script 없이 </p> 반복", "<script></p>"],
    ["& 반복", "&amp"],
    ["< 반복", "<"],
  ];
  it.each(cases)("%s", (_n, unit) => {
    const input = "<html>" + unit.repeat(Math.ceil(N / unit.length));
    // 다른 테스트와 CPU 를 나눌 때의 흔들림을 피하려고 세 번 재서 빠른 쪽을 본다
    const times = [0, 1, 2].map(() => {
      const t = performance.now();
      htmlToTextLinear(input);
      return performance.now() - t;
    });
    expect(Math.min(...times)).toBeLessThan(1000);
  });
});
