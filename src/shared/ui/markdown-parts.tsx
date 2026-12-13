/** Markdown·MarkdownMath 가 같이 쓰는 플러그인·요소 매핑 */
import type { ReactNode } from "react";
import type { Components } from "react-markdown";
import { questionRemarkPlugins } from "../markdown-plugins";
import type { Element, ElementContent } from "hast";
import { Mermaid } from "./Mermaid";
import { CodeBlock } from "./CodeBlock";

// 플러그인 목록은 shared/markdown-plugins 에 하나만 둔다(안전 검사와 같은 목록)
export const remarkPlugins = questionRemarkPlugins as never;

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

const gateCache = new WeakMap<Components, WeakMap<(src: string) => string | null, Components>>();

/**
 * 그림 src 를 허락 함수로 거른다: 허락 못 받은 그림은 img 대신 대체 글자(alt)만 그린다.
 * 같은 (base, allow) 에는 같은 components 객체를 돌려준다 — 렌더마다 img 렌더러가 새로 생기면 React 가 그림을 다시 마운트하므로,
 * 호출하는 쪽은 allow 를 렌더 밖(또는 useCallback)에서 안정적으로 넘긴다
 */
export function withImageGate(base: Components, allow: (src: string) => string | null): Components {
  const byAllow = gateCache.get(base) ?? new WeakMap<(src: string) => string | null, Components>();
  gateCache.set(base, byAllow);
  const hit = byAllow.get(allow);
  if (hit) return hit;
  const made: Components = {
    ...base,
    img: ({ src, alt }) => {
      const ok = typeof src === "string" && src ? allow(src) : null;
      // eslint-disable-next-line @next/next/no-img-element -- 서명 URL 만 통과한 레슨 그림
      return ok ? <img src={ok} alt={alt ?? ""} loading="lazy" /> : <span className="md-a">{alt ?? ""}</span>;
    },
  };
  byAllow.set(allow, made);
  return made;
}
