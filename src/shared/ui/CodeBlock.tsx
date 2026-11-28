"use client";
import { useEffect, useState } from "react";

/**
 * 코드 울타리. 처음에는 색 없는 고정폭 글자로 그리고(서버·클라이언트 첫 그림이 같다),
 * 언어가 붙어 있으면 그때만 구문 색 모듈을 불러와 색을 입힌다. 언어가 없거나 모르는 언어면 색 없이 둔다.
 */
export function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [html, setHtml] = useState<{ code: string; lang: string; html: string } | null>(null);

  useEffect(() => {
    if (!lang) return;
    let alive = true;
    import("./highlight")
      .then(({ highlightCode }) => {
        const out = highlightCode(code, lang);
        if (alive && out !== null) setHtml({ code, lang, html: out });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [code, lang]);

  const colored = html && html.code === code && html.lang === lang ? html.html : null;
  return (
    <div className="md-code">
      {lang && <span className="md-code-lang">{lang}</span>}
      <pre>
        {colored !== null ? (
          // highlight.js 가 본문을 이스케이프한 HTML 이다
          <code className="hljs" dangerouslySetInnerHTML={{ __html: colored }} />
        ) : (
          <code>{code}</code>
        )}
      </pre>
    </div>
  );
}
