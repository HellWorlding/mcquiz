/** $$수식$$ 이 든 글만 쓰는 렌더러 (KaTeX 가 무거워 Markdown 이 next/dynamic 으로 따로 불러온다) */
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import { blockComponents, inlineComponents, remarkPlugins, withImageGate } from "./markdown-parts";

const rehypePlugins = [[rehypeKatex, { throwOnError: false, strict: false }]] as never;

export default function MarkdownMath({ text, inline, imageSrc }: { text: string; inline: boolean; imageSrc?: (src: string) => string | null }) {
  return (
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={imageSrc ? withImageGate(inline ? inlineComponents : blockComponents, imageSrc) : inline ? inlineComponents : blockComponents}>
      {text}
    </ReactMarkdown>
  );
}
