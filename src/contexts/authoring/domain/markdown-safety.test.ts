import { describe, expect, it } from "vitest";
import { checkItemSafety, checkMarkdownSafety } from "./markdown-safety";

const code = (t: string) => {
  const r = checkMarkdownSafety(t);
  return r.ok ? "ok" : r.code;
};
const EV = "http://evil.com/p.png";

describe("checkMarkdownSafety — 거부", () => {
  it.each<[string, string, string]>([
    ["원시 script", "<script>alert(1)</script>", "raw_html"],
    ["속성 있는 div", '<div onclick="x">a</div>', "raw_html"],
    ["HTML 주석", "<!-- 숨김 -->", "raw_html"],
    ["속성 있는 u", '<u class="a">x</u>', "raw_html"],
    ["짝 없는 u", "<u>밑줄만", "raw_html"],
    ["대소문자 섞은 img", "<ImG src=x onerror=1>", "raw_html"],
    ["개행 낀 태그", "<img\nsrc=x>", "raw_html"],
    ["이미지", "![그림](a.png)", "image"],
    ["참조 이미지", `![a][r]\n\n[r]: ${EV}`, "image"],
    ["외부 링크", "[링크](https://evil.com)", "external_link"],
    ["스킴 없는 //", "[링크](//evil.com)", "external_link"],
    ["상대 경로 링크", "[a](/admin/delete)", "external_link"],
    ["앵커 링크", "[a](#x)", "external_link"],
    ["자동 링크", "<https://evil.com>", "external_link"],
    ["맨 URL", "보세요 https://evil.com", "external_link"],
    ["www", "www.evil.com", "external_link"],
    ["맨 이메일", "x@y.com", "external_link"],
    ["mailto", "[a](mailto:x@y.com)", "external_link"],
    ["참조 정의", "[x]: http://evil", "external_link"],
    ["참조 정의 //", "[x]: //evil", "external_link"],
    ["참조 정의 ftp", "[x]: ftp://evil", "external_link"],
    ["참조 링크", "[a][x]\n\n[x]: http://e", "external_link"],
    ["javascript 링크(앞 공백)", "[a](  javascript:alert(1))", "script_like"],
    ["엔티티로 숨긴 javascript", "[a](java&#115;cript:alert(1))", "script_like"],
    ["data URI", "[x](data:text/html;base64,AAA)", "script_like"],
    ["대문자 DATA", "[x](DATA:text/html,a)", "script_like"],
    ["B1-1 4칸 들여쓴 울타리 뒤 이미지", `para\n\n    \`\`\`\n\n![a](${EV})`, "image"],
    ["B1-2 한 줄 수식 뒤 이미지", `$$x$$ ![a](${EV})`, "image"],
    ["B1-2 한 줄 수식 뒤 링크", "$$x$$ [a](https://evil.com)", "external_link"],
    ["B1-3 이스케이프 백틱 이미지", `\\\`![a](${EV})\\\``, "image"],
    ["B1-3 길이 다른 백틱 이미지", `\`![a](${EV})\`\``, "image"],
    ["ZWSP", "a\u200Bb", "control_chars"],
    ["ZWNJ", "a\u200Cb", "control_chars"],
    ["ZWJ", "a\u200Db", "control_chars"],
    ["BOM", "a\uFEFFb", "control_chars"],
    ["U+061C", "a\u061Cb", "control_chars"],
    ["LRM", "a\u200Eb", "control_chars"],
    ["RLM", "a\u200Fb", "control_chars"],
    ["U+2028", "a\u2028b", "control_chars"],
    ["U+2029", "a\u2029b", "control_chars"],
    ["RLO U+202E", "abc\u202Edef", "control_chars"],
    ["U+2066", "a\u2066b", "control_chars"],
    ["U+0000", "a\u0000b", "control_chars"],
    ["C1 U+0085", "a\u0085b", "control_chars"],
    ["코드 안 제어문자", "```\n\u0007\n```", "control_chars"],
    ["엔티티로 만든 bidi", "a&#8238;b", "control_chars"],
    ["mermaid click", '```mermaid\ngraph TD; A-->B\nclick A href "http://evil"\n```', "script_like"],
    ["mermaid call", "```mermaid\ngraph TD; A-->B\nclick A call cb()\n```", "script_like"],
    ["mermaid HTML 라벨", "```mermaid\ngraph TD; A[<img src=x>]-->B\n```", "script_like"],
    ["mermaid 지시문 %%{", "```mermaid\n%%{init: {}}%%\ngraph TD; A-->B\n```", "script_like"],
    ["수식 \\href", "$$\\href{http://evil}{x}$$", "script_like"],
    ["수식 \\url", "$$\\url{http://evil}$$", "script_like"],
    ["수식 \\input", "$$\\input{/etc/passwd}$$", "script_like"],
    ["수식 \\immediate\\write", "$$\\immediate\\write18{x}$$", "script_like"],
    ["수식 \\href javascript", "$$\\href{javascript:alert(1)}{x}$$", "script_like"],
    ["N1 느슨한 표 + 코드처럼 보이는 이미지", `| a | \`b |\n| c | ![i](${EV}) d\` |`, "image"],
  ])("%s", (_n, input, expected) => {
    expect(code(input)).toBe(expected);
  });
});

describe("checkMarkdownSafety — 허용", () => {
  it.each<[string, string]>([
    ["표", "| a | b |\n|---|---|\n| 1 | 2 |"],
    ["코드 블록 안 HTML·링크·이미지", "```c\nif (a<b && c>d) printf(\"<html>\");\n![a](http://e)\n[a](http://e)\n```"],
    ["~~~ 코드", "~~~\n<div>\n~~~"],
    ["인라인 코드 안 태그", "`<T>` 제네릭"],
    ["인라인 코드 안 링크", "`[a](http://e)` 는 글자"],
    ["수식 블록", "$$\na \\le b\n$$"],
    ["수식 부등호 <", "$$a<b$$"],
    ["수식 \\le", "$$x \\le y$$"],
    ["수식 안 < 와 >", "$$a<b>c$$"],
    ["mermaid", "```mermaid\ngraph TD; A-->B\n```"],
    ["<u>", "밑줄 <u>강조</u> 와 탭\t줄바꿈\n"],
    ["허용 인라인 태그 전부", "<mark>a</mark> H<sub>2</sub>O x<sup>2</sup> <ins>b</ins>"],
    ["이스케이프한 태그는 글자", "\\<img src=x>"],
    ["&lt; 는 글자", "&lt;script&gt;alert(1)&lt;/script&gt;"],
    ["전각 꺾쇠는 글자", "＜img＞"],
    ["공백 낀 < img", "< img src=x>"],
    ["스킴 없는 도메인은 링크 아님", "evil.com/x"],
    ["부등호", "x < y 이고 y > z"],
    ["선지 모양 줄", "- [ ] 항목\n2) 보기"],
    ["닫히지 않은 울타리 안의 이미지는 코드", `\`\`\`\n![a](${EV})`],
    ["닫히지 않은 울타리 안의 HTML", "```\n<script>x</script>"],
    ["~~~ 를 ``` 로 닫으려 해도 코드", `~~~\n\`\`\`\n![a](${EV})`],
    ["한 줄 ```js 뒤는 코드", "```js x```"],
    ["문장 속 단일 $ (금액)", "$200 와 $300"],
  ])("%s", (_n, input) => {
    expect(code(input)).toBe("ok");
  });
});

describe("전처리·파싱 예외", () => {
  it("아주 큰 입력도 예외 없이 결과로 끝난다", () => {
    const r = checkMarkdownSafety("|x|\n".repeat(200000));
    expect(typeof r.ok).toBe("boolean");
    if (!r.ok) expect(["parse_failed", "raw_html", "image", "external_link", "script_like", "control_chars"]).toContain(r.code);
  });
});

describe("checkItemSafety", () => {
  const base = { prompt: "q", choices: [{ text: "a" }, { text: "b", explanation: "![x](y)" }, { text: "c" }, { text: "d" }] };
  it("어느 필드인지 알려 준다", () => {
    const r = checkItemSafety(base);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("image");
      expect(r.message).toContain("선지 2 해설");
    }
  });
  it("힌트·해설·질문문도 검사한다", () => {
    const plain = base.choices.map((c) => ({ text: c.text }));
    expect(checkItemSafety({ prompt: "q", choices: plain, hint: "<b>x</b>" })).toMatchObject({ ok: false, code: "raw_html" });
    expect(checkItemSafety({ prompt: "q", choices: plain, explanation: "[a](http://x.y)" })).toMatchObject({ ok: false, code: "external_link" });
    expect(checkItemSafety({ prompt: "<b>x</b>", choices: plain })).toMatchObject({ ok: false, code: "raw_html" });
    expect(checkItemSafety({ prompt: "q", choices: plain })).toEqual({ ok: true });
  });
});
