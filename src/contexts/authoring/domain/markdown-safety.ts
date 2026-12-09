/**
 * 마크다운 안전 검사 (UG16·AU53). 모델 출력·자료 속 문자열은 데이터다 — 렌더 전에 위험한 모양을 거른다.
 * 정규식으로 구간을 짐작하지 않는다: 렌더러와 **같은 remark 플러그인 목록**(@/shared/markdown-plugins)으로 mdast 를 만들어 노드 단위로 판정한다.
 *
 * 렌더러(shared/ui/Markdown.tsx)는 파싱 전에 normalizeLooseTables 를 적용한다. 같은 함수를 import 해 같은 순서로 적용한 문자열을 파싱하므로
 * 전처리가 바뀌어도 검사가 따라간다 (렌더러 전처리를 늘리면 여기도 같이 늘릴 것). 제어문자는 원문과 정규화본 둘 다 본다.
 *
 * 거부 (노드 기준):
 *   image · imageReference                  → image  (url 이 javascript:/data: 면 script_like)
 *   link · linkReference (자동 링크 포함)      → external_link (상대 경로·#앵커·mailto·맨 이메일도 거부)
 *   definition (참조 정의)                    → external_link
 *   html (허용 태그 짝이 아닌 모든 HTML·주석)   → raw_html  (속성 없는 <u>·<mark>·<sub>·<sup>·<ins> 짝은 remarkInlineHtml 이 요소로 바꾸므로 통과)
 *   mermaid 코드의 click·href·call·callback·%%{ 지시문, 수식의 \href·\url·\includegraphics·\input·\write·\immediate 류 매크로 → script_like (부등호 `<` 는 허용)
 *   제어문자·bidi·제로폭 (원문 전체와 모든 노드 값)  → control_chars
 * 허용: 표 · 코드 블록(글자로 그려진다 — 안의 링크·HTML 은 검사하지 않음) · 인라인 코드 · `$$수식$$` · mermaid · 이스케이프된 `\<img>`(글자).
 * 닫히지 않은 코드 울타리는 문서 끝까지 코드다(렌더러도 같다). 들여쓴(4칸) 울타리는 코드가 아니므로 뒤 내용이 그대로 검사된다.
 */
import { remark } from "remark";
import { questionRemarkPlugins } from "@/shared/markdown-plugins";
import { normalizeLooseTables } from "@/shared/ui/markdown-normalize";
import type { GeneratedItem } from "./generated-item";

export type SafetyCode = "raw_html" | "image" | "external_link" | "script_like" | "control_chars" | "parse_failed";
export type SafetyResult = { ok: true } | { ok: false; code: SafetyCode; message: string };

/** 제어문자(C0·C1, 탭·줄바꿈 제외) · 소프트 하이픈 · 제로폭(U+200B~200F) · U+061C · 줄/문단 구분(2028·2029) · bidi(202A~202E, 2066~2069) · BOM */
export const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/;

const FAIL = (code: SafetyCode, message: string): SafetyResult => ({ ok: false, code, message });

type MdNode = { type: string; value?: string; url?: string; alt?: string | null; title?: string | null; lang?: string | null; children?: MdNode[] };

const SCRIPT_URL = /^[\s\u0000-\u001F]*(javascript|vbscript|data)\s*:/i;
const MERMAID_DIRECTIVE = /(^|\s)(click|call|callback|href|link)\b|%%\{|<\s*[a-z]/im;
const MATH_DANGER = /\\(href|url|includegraphics|html\w*|write|immediate|input|include|openin|openout|read|def|newcommand|let)\b/i;

const processor = remark().use(questionRemarkPlugins as never);

function judge(n: MdNode): SafetyResult | null {
  for (const s of [n.value, n.url, n.alt, n.title]) if (typeof s === "string" && CONTROL_CHARS.test(s)) return FAIL("control_chars", "제어문자 또는 방향 조작 문자가 들어 있습니다");
  switch (n.type) {
    case "image":
    case "imageReference":
      if (n.url && SCRIPT_URL.test(n.url)) return FAIL("script_like", "javascript:·data: 주소가 들어 있습니다");
      return FAIL("image", "이미지는 허용되지 않습니다");
    case "link":
    case "definition":
      if (n.url && SCRIPT_URL.test(n.url)) return FAIL("script_like", "javascript:·data: 주소가 들어 있습니다");
      return FAIL("external_link", "링크는 허용되지 않습니다");
    case "linkReference":
      return FAIL("external_link", "링크는 허용되지 않습니다");
    case "html":
      return FAIL("raw_html", "원시 HTML 은 허용되지 않습니다 (속성 없는 <u>·<mark>·<sub>·<sup>·<ins> 짝만 가능)");
    case "code":
      if (n.lang?.toLowerCase() === "mermaid" && MERMAID_DIRECTIVE.test(n.value ?? "")) return FAIL("script_like", "mermaid 의 click·href·지시문·HTML 은 허용되지 않습니다");
      return null;
    case "math":
    case "inlineMath":
      if (MATH_DANGER.test(n.value ?? "")) return FAIL("script_like", "수식에 \\href·\\url 같은 위험한 명령이 있습니다");
      return null;
    default:
      return null;
  }
}

function walk(n: MdNode): SafetyResult | null {
  const r = judge(n);
  if (r) return r;
  for (const c of n.children ?? []) {
    const cr = walk(c);
    if (cr) return cr;
  }
  return null;
}

export function checkMarkdownSafety(text: string): SafetyResult {
  if (CONTROL_CHARS.test(text)) return FAIL("control_chars", "제어문자 또는 방향 조작 문자가 들어 있습니다");
  let tree: MdNode;
  try {
    const src = normalizeLooseTables(text);
    if (CONTROL_CHARS.test(src)) return FAIL("control_chars", "제어문자 또는 방향 조작 문자가 들어 있습니다");
    tree = processor.runSync(processor.parse(src)) as unknown as MdNode;
  } catch {
    return FAIL("parse_failed", "본문을 해석할 수 없어요");
  }
  return walk(tree) ?? { ok: true };
}

const FIELD_LABEL = (name: string, r: SafetyResult): SafetyResult => (r.ok ? r : { ...r, message: `${name}: ${r.message}` });

/** 문항의 질문문·선지·해설·선지 해설·힌트 전부를 검사한다. 첫 위반을 돌려준다 */
export function checkItemSafety(item: Pick<GeneratedItem, "prompt" | "choices" | "explanation" | "hint">): SafetyResult {
  const fields: [string, string | undefined][] = [["질문문", item.prompt]];
  item.choices.forEach((c, i) => {
    fields.push([`선지 ${i + 1}`, c.text], [`선지 ${i + 1} 해설`, c.explanation]);
  });
  fields.push(["해설", item.explanation], ["힌트", item.hint]);
  for (const [name, value] of fields) {
    if (value === undefined) continue;
    const r = checkMarkdownSafety(value);
    if (!r.ok) return FIELD_LABEL(name, r);
  }
  return { ok: true };
}
