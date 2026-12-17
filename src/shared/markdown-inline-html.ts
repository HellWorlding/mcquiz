/**
 * 마크다운 본문에서 허용하는 인라인 HTML 태그 (순수 remark 플러그인, UI·점검 공용).
 *
 * raw HTML 은 원칙적으로 글자로 남긴다 (`<요구사항>`, `<class 'int'>` 가 사라지지 않게).
 * 예외로 아래 태그만, **속성 없이 정확히** `<u>…</u>` 꼴일 때 요소로 바꾼다:
 *   u(밑줄 — 기본키 표기), mark(형광펜), sub/sup(첨자), ins(밑줄, u 와 같음)
 * `<br>`·`<br/>`(속성 없음)은 줄바꿈으로 바꾼다 — 표 칸 안에서는 마크다운으로 줄을 바꿀 방법이 없다.
 * 짝이 맞지 않거나 속성이 붙어 있으면 그대로 글자다. 속성을 받지 않으므로 XSS 표면이 없다.
 */
import type { Node, Parent } from "unist";

export const ALLOWED_INLINE_TAGS = ["u", "mark", "sub", "sup", "ins"] as const;
export type AllowedInlineTag = (typeof ALLOWED_INLINE_TAGS)[number];

const OPEN = /^<(u|mark|sub|sup|ins)>$/i;
const CLOSE = /^<\/(u|mark|sub|sup|ins)>$/i;
const BR = /^<br\s*\/?>$/i;

/** 플러그인이 만드는 노드 (mdast 에 없는 종류). data.hName 으로 hast 요소가 된다 */
export type InlineHtmlNode = Parent & { type: "inlineHtml"; tag: AllowedInlineTag; data: { hName: AllowedInlineTag } };

type HtmlNode = Node & { type: "html"; value: string };
const isHtml = (n: Node): n is HtmlNode => n.type === "html" && typeof (n as HtmlNode).value === "string";
const isParent = (n: Node): n is Parent => Array.isArray((n as Parent).children);

function wrapChildren(children: Node[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < children.length; i++) {
    const n = children[i];
    if (isHtml(n) && BR.test(n.value.trim())) {
      out.push({ type: "break" });
      continue;
    }
    const open = isHtml(n) ? OPEN.exec(n.value.trim()) : null;
    if (open) {
      const tag = open[1].toLowerCase() as AllowedInlineTag;
      // 같은 태그의 닫는 짝을 형제 중에서 찾는다 (중첩은 깊이로 센다)
      let depth = 0;
      let j = -1;
      for (let k = i + 1; k < children.length; k++) {
        const c = children[k];
        if (!isHtml(c)) continue;
        const v = c.value.trim();
        const o = OPEN.exec(v);
        const cl = CLOSE.exec(v);
        if (o && o[1].toLowerCase() === tag) depth++;
        else if (cl && cl[1].toLowerCase() === tag) {
          if (depth === 0) {
            j = k;
            break;
          }
          depth--;
        }
      }
      if (j > i) {
        const inner = wrapChildren(children.slice(i + 1, j));
        const node: InlineHtmlNode = { type: "inlineHtml", tag, data: { hName: tag }, children: inner as Parent["children"] };
        out.push(node);
        i = j;
        continue;
      }
    }
    if (isParent(n)) n.children = wrapChildren(n.children) as Parent["children"];
    out.push(n);
  }
  return out;
}

/** remark 플러그인: 허용 태그 짝을 inlineHtml 노드로 감싼다. 나머지 html 노드는 그대로(=글자) */
export function remarkInlineHtml() {
  return (tree: Node) => {
    // 문단 밖에 홀로 있는 html 블록(<br> 한 줄)은 건드리지 않는다: 문단·칸 안의 것만 바꾼다
    if (isParent(tree)) for (const block of tree.children) if (isParent(block)) block.children = wrapChildren(block.children) as Parent["children"];
  };
}
