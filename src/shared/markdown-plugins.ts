/**
 * 문항 본문 마크다운의 remark 플러그인 목록 — 화면 렌더러(shared/ui/markdown-parts)와 안전 검사(authoring)가 **같은 목록**을 쓴다.
 * 여기에 React 는 없다. 플러그인을 바꾸면 두 쪽이 함께 바뀐다(검사와 렌더가 어긋나는 것이 가장 큰 구멍이다).
 * 단일 $ 는 수식이 아니다 ($200 같은 금액). 수식은 $$…$$ 만. 단일 ~ 도 취소선이 아니다. 취소선은 ~~…~~ 만.
 * raw HTML 은 글자로 남기되, 속성 없는 <u>·<mark>·<sub>·<sup>·<ins> 짝만 요소로.
 */
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkBreaks from "remark-breaks";
import { remarkInlineHtml } from "./markdown-inline-html";

export const questionRemarkPlugins = [[remarkGfm, { singleTilde: false }], [remarkMath, { singleDollarTextMath: false }], remarkBreaks, remarkInlineHtml] as const;

/** 렌더러가 요소로 그리는 인라인 HTML 태그(속성 없는 짝)는 markdown-inline-html 의 ALLOWED_INLINE_TAGS 하나다. 안전 검사는 이 밖의 HTML 을 거부한다 */
export { ALLOWED_INLINE_TAGS } from "./markdown-inline-html";
