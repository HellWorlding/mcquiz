import type { Nodes, Parents, Root } from "mdast";
import { normalizeLooseTables } from "@/shared/ui/markdown-normalize";
import type { MarkdownProbe } from "../application/ports";

/**
 * MarkdownProbe 구현 (D-022 본문 점검). 화면 렌더러(src/shared/ui/Markdown.tsx)와 같은 파서 설정:
 * remark(remark-parse) + remark-gfm(singleTilde: false) + remark-math(singleDollarTextMath: false). raw HTML 은 글자로 본다 —
 * 화면은 허용 인라인 HTML(속성 없는 `<u>`·`<mark>`·`<sub>`·`<sup>`·`<ins>` 짝, @/shared/markdown-inline-html)만 요소로 그리는데,
 * 그 태그도 여기서는 html 노드(원문 그대로)로 세므로 "깨짐" 이 아니다. 나머지 HTML 은 화면에서도 글자다.
 *
 * 판정: mdast 를 "화면에 보이는 글자" 로 이어 붙여 원문과 비교한다 (공백은 모두 지우고 비교 — 줄바꿈·띄어쓰기 차이는 보지 않는다).
 *  - text 노드는 value (이스케이프·엔티티가 풀린 글자)
 *  - 의도한 마크다운으로 보는 것은 원문 그대로 센다: 코드(울타리·인라인), 수식($$), raw HTML(글자 또는 허용 인라인 요소), 표(파이프),
 *    목록 머리(-, *, 1.) — 이것들은 글자가 사라지지 않거나 사라져도 모양으로 그대로 보인다
 *  - 그 밖의 문법 기호(강조 *, _, 제목 #, 인용 >, 구분선 ---, 링크 []() 등)가 사라지면 "깨짐" 이고 이유를 붙인다
 * 표 안의 강조처럼 원문 그대로 센 덩어리 안의 문제도 이유로 잡는다.
 * 글자가 남아도 모양이 크게 달라지는 것도 깨짐으로 본다: 4칸 들여쓴 줄이 코드 블록이 됨, 문단 줄 머리 공백 2칸 이상이 사라짐,
 * 줄 머리 `* ` / `+ ` 가 글머리표(•)로 바뀜, 표 머리보다 많은 칸의 글자가 사라짐. 연속 공백·여러 빈 줄이 접히는 것은
 * 깨짐이 아니다 (lintMarkdown 의 whitespace 경고).
 * 판정 전에 화면과 같은 전처리(normalizeLooseTables: 구분선 없는 파이프 표 보정)를 한다.
 */

type Processor = { parse(text: string): Root };
let processor: Promise<Processor> | null = null;

async function load(): Promise<Processor> {
  const [{ remark }, { default: remarkGfm }, { default: remarkMath }] = await Promise.all([import("remark"), import("remark-gfm"), import("remark-math")]);
  return remark().use(remarkGfm, { singleTilde: false }).use(remarkMath, { singleDollarTextMath: false });
}

const squash = (s: string) => s.replace(/\s+/g, "");

/** 원문 그대로 세는 노드 (의도한 마크다운이거나 글자로 보이는 것) */
const VERBATIM = new Set(["code", "inlineCode", "math", "inlineMath", "html", "table"]);

/** 줄 머리 공백 폭 (탭은 다음 4의 배수까지) */
function indentWidth(line: string): number {
  let w = 0;
  for (const ch of line) {
    if (ch === " ") w++;
    else if (ch === "\t") w += 4 - (w % 4);
    else break;
  }
  return w;
}

/** base: 감싼 블록(루트·목록 항목)의 내용이 시작하는 열(0부터) · inCell: 표 칸 안 */
type Ctx = { base: number; inCell: boolean };

export function probeTree(text: string, tree: Root): { changed: boolean; reasons: string[] } {
  const reasons = new Set<string>();
  const lines = text.split("\n");
  const src = (n: Nodes) => (n.position?.start.offset !== undefined && n.position.end.offset !== undefined ? text.slice(n.position.start.offset, n.position.end.offset) : "");
  const childrenText = (n: Parents): string => n.children.map((c) => visible(c as Nodes)).join("");

  const inspect = (n: Nodes, ctx: Ctx): void => {
    let next = ctx;
    switch (n.type) {
      case "emphasis":
      case "strong":
        reasons.add("* 또는 _ 가 기울임·굵게로 바뀌어 기호가 사라짐");
        break;
      case "delete":
        reasons.add("~~ 가 취소선으로 바뀜");
        break;
      case "heading":
        reasons.add(src(n).trimStart().startsWith("#") ? "줄 머리 # 가 제목으로 바뀜" : "다음 줄의 === / --- 때문에 제목으로 바뀜");
        break;
      case "thematicBreak":
        reasons.add("--- / *** / ___ 줄이 구분선으로 바뀜");
        break;
      case "blockquote":
        reasons.add("줄 머리 > 가 인용으로 바뀜");
        break;
      case "link": {
        const label = n.children.map((c) => visible(c as Nodes)).join("");
        if (squash(label) !== squash(src(n))) reasons.add("[글](주소) 가 링크로 바뀌어 주소가 사라짐");
        break;
      }
      case "linkReference":
      case "imageReference":
      case "definition":
        reasons.add("[글] / [이름]: 참조 문법으로 해석됨");
        break;
      case "image":
        reasons.add("![글](주소) 가 그림으로 바뀜");
        break;
      case "footnoteReference":
      case "footnoteDefinition":
        reasons.add("[^이름] 이 각주로 바뀜");
        break;
      case "break":
        if (src(n).startsWith("\\")) reasons.add("줄 끝 \\ 가 줄바꿈으로 바뀌어 사라짐");
        break;
      case "text": {
        // 표 칸 안의 \| 는 칸 구분이 아닌 글자 | 를 쓰는 정식 방법이다
        const raw = ctx.inCell ? src(n).replace(/\\\|/g, "|") : src(n);
        if (squash(n.value) !== squash(raw)) reasons.add("\\ 이스케이프 또는 &…; 엔티티가 풀려 글자가 바뀜");
        break;
      }
      case "paragraph": {
        // 문단의 줄 머리 공백은 화면에서 사라진다 (목록 항목 안이면 항목 내용 열을 기준으로)
        const [a, b] = [n.position?.start.line, n.position?.end.line];
        if (a !== undefined && b !== undefined)
          for (let l = a; l <= b; l++) if (indentWidth(lines[l - 1] ?? "") - ctx.base >= 2) reasons.add("줄 머리 공백(들여쓰기)이 사라짐");
        break;
      }
      case "table": {
        const head = n.children[0]?.children.length ?? 0;
        for (const row of n.children.slice(1))
          if (row.children.slice(head).some((c) => squash(visible(c as Nodes)) !== "")) reasons.add("표 머리보다 칸이 많은 줄의 남는 칸 글자가 사라짐");
        break;
      }
      case "tableCell":
        next = { ...ctx, inCell: true };
        break;
      case "math":
        if (!src(n).trimEnd().endsWith("$$")) reasons.add("닫히지 않은 $$ 뒤가 모두 수식이 됨");
        break;
      case "code": {
        const open = /^(`{3,}|~{3,})/.exec(src(n));
        if (!open) {
          reasons.add("4칸 이상 들여쓴 줄이 코드 블록으로 바뀜");
          break;
        }
        // 닫는 울타리는 원본 줄로 본다: 감싼 블록 기준 3칸까지만 들여쓸 수 있다 (4칸 이상이면 코드 내용)
        const [a, b] = [n.position?.start.line, n.position?.end.line];
        const last = a !== undefined && b !== undefined && b > a ? (lines[b - 1] ?? "") : "";
        const close = /^(\s*)(`{3,}|~{3,})\s*$/.exec(last);
        const closed = close !== null && indentWidth(close[1]) - ctx.base <= 3 && close[2][0] === open[1][0] && close[2].length >= open[1].length;
        if (!closed) reasons.add("닫히지 않은 ``` 뒤가 모두 코드가 됨");
        break;
      }
      case "list":
        if (n.ordered) {
          const start = n.start ?? 1;
          n.children.forEach((item, i) => {
            const m = /^\s*(\d+)[.)]/.exec(src(item as Nodes));
            if (m && Number(m[1]) !== start + i) reasons.add(`번호 목록 번호가 바뀜 (원문 ${m[1]} → 화면 ${start + i})`);
          });
        } else {
          for (const item of n.children) if (/^[*+]/.test(src(item as Nodes).trimStart())) reasons.add("줄 머리 * / + 가 글머리표(•)로 바뀌어 기호가 사라짐");
        }
        break;
      case "listItem": {
        if (n.children[0]?.type === "list") reasons.add("줄 머리 번호·기호가 겹쳐 목록 안의 목록이 됨");
        const col = n.children[0]?.position?.start.column;
        if (col !== undefined) next = { ...ctx, base: col - 1 };
        break;
      }
    }
    if ("children" in n) for (const c of n.children) inspect(c as Nodes, next);
  };

  /** 화면에 보이는 글자 (공백 비교용) */
  const visible = (n: Nodes): string => {
    if (VERBATIM.has(n.type)) return src(n);
    if (n.type === "text") return n.value;
    if (n.type === "listItem") {
      // 목록 머리(-, *, 1.)는 모양으로 보이므로 원문 그대로 센다
      const first = n.children[0];
      const head = first?.position?.start.offset !== undefined && n.position?.start.offset !== undefined ? text.slice(n.position.start.offset, first.position.start.offset) : "";
      return head + childrenText(n);
    }
    if (n.type === "break") return "";
    if ("children" in n) return childrenText(n);
    return "";
  };

  inspect(tree, { base: 0, inCell: false });
  const changed = squash(visible(tree)) !== squash(text) || reasons.size > 0;
  if (changed && reasons.size === 0) reasons.add("글자가 달라짐");
  return { changed, reasons: [...reasons] };
}

/** 렌더러와 같은 전처리·설정으로 파싱해 판정한다. 파서는 처음 부를 때 한 번 읽는다 */
export const remarkProbe: MarkdownProbe = async (text) => {
  processor ??= load();
  const p = await processor;
  const src = normalizeLooseTables(text);
  return probeTree(src, p.parse(src));
};
