import { describe, expect, it } from "vitest";
import { remark } from "remark";
import { remarkInlineHtml, type InlineHtmlNode } from "./markdown-inline-html";
import type { Node, Parent } from "unist";

function tree(md: string): Parent {
  const p = remark().use(remarkInlineHtml);
  const t = p.parse(md);
  return p.runSync(t) as unknown as Parent;
}
function flat(n: Node, out: string[] = []): string[] {
  const x = n as Parent & { type: string; value?: string; tag?: string };
  if (x.type === "inlineHtml") out.push(`<${x.tag}>`);
  if (x.type === "text" || x.type === "html") out.push(`${x.type}:${x.value}`);
  if (Array.isArray(x.children)) for (const c of x.children) flat(c, out);
  if (x.type === "inlineHtml") out.push(`</${x.tag}>`);
  return out;
}

describe("허용 인라인 HTML (u·mark·sub·sup·ins)", () => {
  it("짝이 맞는 <u>…</u> 는 inlineHtml 노드가 되고 hName 이 u 다", () => {
    const t = tree("학생(<u>학번</u>, 이름)");
    const para = t.children[0] as Parent;
    const u = para.children.find((c) => c.type === "inlineHtml") as InlineHtmlNode;
    expect(u.data.hName).toBe("u");
    expect(flat(t)).toEqual(["text:학생(", "<u>", "text:학번", "</u>", "text:, 이름)"]);
  });
  it("중첩·다른 태그 섞임도 짝대로 감싼다", () => {
    expect(flat(tree("<mark>x<sub>i</sub></mark>"))).toEqual(["<mark>", "text:x", "<sub>", "text:i", "</sub>", "</mark>"]);
  });
  it("표 칸 안에서도 된다", () => {
    const md = "| <u>학번</u> | 이름 |\n|---|---|\n| 1 | 김 |";
    expect(flat(tree(md))).toContain("<u>");
  });
  it("<br>·<br/> 는 줄바꿈(break) 노드가 된다. 속성이 붙으면 글자, 코드 안은 그대로", () => {
    const kinds = (md: string) => JSON.stringify(tree(md)).match(/"type":"(?:break|html|inlineCode)"/g) ?? [];
    expect(kinds("| 가<br>나 | **다**<br/>라 |\n|---|---|\n| 1<BR />2 | 3 |")).toEqual(['"type":"break"', '"type":"break"', '"type":"break"']);
    expect(kinds('가<br class="x">나')).toEqual(['"type":"html"']);
    expect(kinds("`<br>`")).toEqual(['"type":"inlineCode"']);
  });
  it("문단 밖의 허용 태그 짝은 전처럼 감싸고, 홀로 있는 <br> 줄은 글자로 둔다", () => {
    expect(flat(tree("<u>\n\n내용\n\n</u>"))).toEqual(["<u>", "text:내용", "</u>"]);
    expect(JSON.stringify(tree("가\n\n<br>\n\n나"))).not.toContain('"type":"break"');
  });
  it("짝이 없거나 속성이 있거나 허용 밖 태그는 그대로 html(글자) 로 남는다", () => {
    expect(flat(tree("<u>열림만"))).toEqual(["html:<u>", "text:열림만"]);
    expect(flat(tree('<u class="x">a</u>'))).toEqual(['html:<u class="x">', "text:a", "html:</u>"]);
    expect(flat(tree("<b>굵게</b> <img src=x onerror=alert(1)>"))).toEqual(["html:<b>", "text:굵게", "html:</b>", "text: ", "html:<img src=x onerror=alert(1)>"]);
    // 태그 모양이 아닌 글(<요구사항>, 따옴표 속성 없는 <class 'int'>)은 애초에 text 다
    expect(flat(tree("<요구사항> <class 'int'>"))).toEqual(["text:<요구사항> <class 'int'>"]);
  });
});
