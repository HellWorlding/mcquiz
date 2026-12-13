import { memo } from "react";
import dynamic from "next/dynamic";
import ReactMarkdown from "react-markdown";
import { normalizeLooseTables } from "./markdown-normalize";
import { blockComponents, inlineComponents, remarkPlugins, withImageGate } from "./markdown-parts";

export type TextFormat = "markdown" | "plain";

/** 문항 객체의 format (없으면 markdown). 아직 format 이 실리지 않은 타입에서도 쓸 수 있게 unknown 을 받는다 */
export function formatOf(q: unknown): TextFormat {
  return q && typeof q === "object" && (q as { format?: unknown }).format === "plain" ? "plain" : "markdown";
}

type Props = {
  text: string | null | undefined;
  /** plain 이면 지금처럼 줄바꿈만 살린 글자 그대로 */
  format?: TextFormat;
  /** 선지 버튼·한 줄 안: 문단 여백 없이 span 으로 그린다 (button 안에 링크를 만들지 않는다) */
  inline?: boolean;
  className?: string;
  /** 주면 그림을 이 함수가 허락한 src 로만 그린다(null 이면 대체 글자). 안 주면 기존 동작 그대로 (레슨 본문이 서명 URL 만 허락하려고 씀) */
  imageSrc?: (src: string) => string | null;
};

// KaTeX(gzip 약 87KB) 는 $$ 가 든 글을 그릴 때만 불러온다. 서버 렌더(SSR) 는 그대로 수식까지 그린다
const MarkdownMath = dynamic(() => import("./MarkdownMath"));

/**
 * 문항·해설·자료 조각·챗봇 답을 그리는 공용 렌더러.
 * - GFM(표·목록·~~취소선~~), $$수식$$(KaTeX, 그때만 지연 로드), ```코드``` (언어 라벨 + 구문 색은 그때만 지연 로드), ```mermaid``` (그 블록이 있을 때만 지연 로드)
 * - raw HTML 은 해석하지 않고 글자로 남긴다 (`<요구사항>` 같은 글이 사라지지 않게)
 * - 소프트 줄바꿈은 <br> (whitespace-pre-wrap 과 같은 느낌)
 * - 머리 구분선 없는 파이프 표는 normalizeLooseTables 로 표로 만든다
 */
export const Markdown = memo(function Markdown({ text, format = "markdown", inline = false, className = "", imageSrc }: Props) {
  if (!text) return null;
  if (format === "plain") {
    const cls = `whitespace-pre-wrap ${className}`.trim();
    return inline ? <span className={cls}>{text}</span> : <div className={cls}>{text}</div>;
  }
  const src = normalizeLooseTables(text);
  const comps = imageSrc ? withImageGate(inline ? inlineComponents : blockComponents, imageSrc) : inline ? inlineComponents : blockComponents;
  const body = src.includes("$$") ? (
    <MarkdownMath text={src} inline={inline} imageSrc={imageSrc} />
  ) : (
    <ReactMarkdown remarkPlugins={remarkPlugins} components={comps}>
      {src}
    </ReactMarkdown>
  );
  return inline ? <span className={`md md-inline ${className}`.trim()}>{body}</span> : <div className={`md ${className}`.trim()}>{body}</div>;
});
