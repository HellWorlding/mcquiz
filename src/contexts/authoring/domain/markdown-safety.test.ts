import { describe, expect, it } from "vitest";
import { checkItemSafety, checkMarkdownSafety } from "./markdown-safety";

const code = (t: string) => {
  const r = checkMarkdownSafety(t);
  return r.ok ? "ok" : r.code;
};

describe("checkMarkdownSafety", () => {
  it("거부: 각 코드", () => {
    expect(code("<script>alert(1)</script>")).toBe("raw_html");
    expect(code('<div onclick="x">a</div>')).toBe("raw_html");
    expect(code("<!-- 숨김 -->")).toBe("raw_html");
    expect(code('<u class="a">x</u>')).toBe("raw_html");
    expect(code("![그림](a.png)")).toBe("image");
    expect(code("[링크](https://evil.com)")).toBe("external_link");
    expect(code("[링크](//evil.com)")).toBe("external_link");
    expect(code("<https://evil.com>")).toBe("external_link");
    expect(code("보세요 https://evil.com")).toBe("external_link");
    expect(code("[x]: http://a.b")).toBe("external_link");
    expect(code("[x](javascript:alert(1))")).toBe("script_like");
    expect(code("[x](data:text/html;base64,AAA)")).toBe("script_like");
    expect(code("a\u0000b")).toBe("control_chars");
    expect(code("abc‮def")).toBe("control_chars");
    expect(code("a⁦b")).toBe("control_chars");
  });
  it("허용: 표·코드·수식·mermaid·<u>·평문", () => {
    expect(code("| a | b |\n|---|---|\n| 1 | 2 |")).toBe("ok");
    expect(code("```c\nif (a<b && c>d) printf(\"<html>\");\n```")).toBe("ok");
    expect(code("~~~\n<div>\n~~~")).toBe("ok");
    expect(code("`<T>` 제네릭")).toBe("ok");
    expect(code("$$\na<b\n$$")).toBe("ok");
    expect(code("```mermaid\ngraph TD; A-->B\n```")).toBe("ok");
    expect(code("밑줄 <u>강조</u> 와 탭\t줄바꿈\n")).toBe("ok");
    expect(code("x < y 이고 y > z")).toBe("ok");
    expect(code("- [ ] 항목\n2) 보기")).toBe("ok");
  });
  it("코드 안의 HTML 은 허용하되 제어문자는 코드 안에서도 거부", () => {
    expect(code("```\n\u0007\n```")).toBe("control_chars");
  });
  it("checkItemSafety 는 어느 필드인지 알려 준다", () => {
    const base = { prompt: "q", choices: [{ text: "a" }, { text: "b", explanation: "![x](y)" }, { text: "c" }, { text: "d" }] };
    const r = checkItemSafety(base);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("image");
      expect(r.message).toContain("선지 2 해설");
    }
    expect(checkItemSafety({ ...base, choices: base.choices.map((c) => ({ text: c.text })), hint: "<b>x</b>" })).toMatchObject({ ok: false, code: "raw_html" });
    expect(checkItemSafety({ ...base, choices: base.choices.map((c) => ({ text: c.text })), explanation: "[a](http://x.y)" })).toMatchObject({ ok: false, code: "external_link" });
    expect(checkItemSafety({ prompt: "<b>x</b>", choices: [] })).toMatchObject({ ok: false });
  });
});
