/** Markdown·MarkdownMath 가 같이 쓰는 플러그인·요소 매핑 */
import type { ReactNode } from "react";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkBreaks from "remark-breaks";
import { remarkInlineHtml } from "../markdown-inline-html";
import type { Element, ElementContent } from "hast";
import { Mermaid } from "./Mermaid";
import { CodeBlock } from "./CodeBlock";

// 단일 $ 는 수식이 아니다 (영어 과목의 $200 같은 금액). 수식은 $$…$$ 만.
// 단일 ~ 도 취소선이 아니다 (3~5개 같은 범위 표기). 취소선은 ~~…~~ 만.
// raw HTML 은 글자로 남기되, 속성 없는 <u>·<mark>·<sub>·<sup>·<ins> 짝만 요소로 (기본키 밑줄·형광펜·첨자)
export const remarkPlugins = [[remarkGfm, { singleTilde: false }], [remarkMath, { singleDollarTextMath: false }], remarkBreaks, remarkInlineHtml] as never;

function textOf(nodes: ElementContent[]): string {
  return nodes.map((n) => (n.type === "text" ? n.value : n.type === "element" ? textOf(n.children) : "")).join("");
}

function codeBlock(node: Element | undefined, fallback: ReactNode) {
  const code = node?.children.find((c): c is Element => c.type === "element" && c.tagName === "code");
  const cls = code?.properties?.className;
  const lang = (Array.isArray(cls) ? cls : [])
    .map(String)
    .find((c) => c.startsWith("language-"))
    ?.slice("language-".length);
  const source = code ? textOf(code.children).replace(/\n$/, "") : "";
  if (lang === "mermaid" && source) return <Mermaid code={source} />;
  if (code) return <CodeBlock code={source} lang={lang} />;
  return (
    <div className="md-code">
      <pre>{fallback}</pre>
    </div>
  );
}

export const blockComponents: Components = {
  pre: ({ node, children }) => codeBlock(node, children),
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  // urlTransform 이 javascript:·data: 를 지운 링크(href 없음)는 링크를 만들지 않는다
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span className="md-a">{children}</span>
    ),
  // eslint-disable-next-line @next/next/no-img-element -- 문항 본문의 외부 그림 (크기 모름)
  img: ({ src, alt }) => (typeof src === "string" && src ? <img src={src} alt={alt ?? ""} loading="lazy" /> : null),
};

export const inlineComponents: Components = {
  ...blockComponents,
  p: ({ children }) => <span className="md-p">{children}</span>,
  // 선지 버튼 안에서는 링크를 만들지 않는다 (버튼 클릭이 링크로 새지 않게)
  a: ({ children }) => <span className="md-a">{children}</span>,
};
