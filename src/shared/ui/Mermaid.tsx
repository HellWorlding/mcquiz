"use client";
import { useEffect, useId, useState } from "react";

const prefersDark = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;

/** ```mermaid 블록: 이 컴포넌트가 화면에 있을 때만 mermaid 를 불러와 SVG 로 그린다. 실패하면 코드를 그대로 보여 준다 */
export function Mermaid({ code }: { code: string }) {
  const baseId = `mmd-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const on = () => setIsDark(prefersDark());
    on();
    mq?.addEventListener("change", on);
    return () => mq?.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    let alive = true;
    const renderId = `${baseId}-${isDark ? "d" : "l"}`;
    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        // suppressErrorRendering: 구문 오류 때 mermaid 가 body 에 오류 SVG 를 남기지 않게 (우리는 원문으로 대체한다)
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true, theme: isDark ? "dark" : "default" });
        const out = await mermaid.render(renderId, code);
        if (alive) {
          setSvg(out.svg);
          setFailed(false);
        }
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [code, baseId, isDark]);

  if (svg && !failed) return <div className="md-mermaid" role="img" aria-label={`mermaid: ${code.split("\n").find((l) => l.trim()) ?? "diagram"}`} dangerouslySetInnerHTML={{ __html: svg }} />;
  return (
    <div className="md-code">
      <span className="md-code-lang">mermaid</span>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}
