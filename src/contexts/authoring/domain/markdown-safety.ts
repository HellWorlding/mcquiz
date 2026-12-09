/**
 * 마크다운 안전 검사 (UG16·AU53). 모델 출력·자료 속 문자열은 데이터다 — 렌더 전에 위험한 모양을 거른다.
 * 거부: 원시 HTML(`<u>` 만 허용) · 이미지 · 외부 링크/자동 링크 · javascript:/data: URI · 제어문자·bidi 문자.
 * 허용: 표 · 코드 블록(``` · ~~~) · 인라인 코드 · `$$수식$$` · mermaid.
 * 코드 블록·인라인 코드·`$$` 블록 안은 렌더러가 글자 그대로 보여 주므로 HTML·링크 검사에서 뺀다 (제어문자 검사는 전체).
 */
import type { GeneratedItem } from "./generated-item";

export type SafetyCode = "raw_html" | "image" | "external_link" | "script_like" | "control_chars";
export type SafetyResult = { ok: true } | { ok: false; code: SafetyCode; message: string };

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/;

/** 코드 울타리·`$$` 블록·인라인 코드를 같은 길이의 공백 줄로 바꾼다 (검사 대상에서 뺀다) */
function stripLiteral(text: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  let math = false;
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (fence) {
      if (t.startsWith(fence)) fence = null;
      out.push("");
      continue;
    }
    if (math) {
      if (t.includes("$$")) math = false;
      out.push("");
      continue;
    }
    const f = /^(`{3,}|~{3,})/.exec(t);
    if (f) {
      fence = f[1].slice(0, 3);
      out.push("");
      continue;
    }
    if (t.startsWith("$$")) {
      if (!t.slice(2).includes("$$")) math = true;
      out.push("");
      continue;
    }
    out.push(line.replace(/`+[^`\n]*`+/g, ""));
  }
  return out.join("\n");
}

const FAIL = (code: SafetyCode, message: string): SafetyResult => ({ ok: false, code, message });

export function checkMarkdownSafety(text: string): SafetyResult {
  if (CONTROL.test(text)) return FAIL("control_chars", "제어문자 또는 방향 조작 문자가 들어 있습니다");
  const s = stripLiteral(text);
  if (/javascript\s*:|vbscript\s*:|(?:^|[\s(<"'=\]])data:[a-z]+\/[a-z0-9.+-]+/i.test(s)) return FAIL("script_like", "javascript:·data: 주소가 들어 있습니다");
  if (/!\[/.test(s)) return FAIL("image", "이미지는 허용되지 않습니다");
  if (/\]\(\s*(?:https?:)?\/\//i.test(s) || /\bhttps?:\/\//i.test(s) || /\bwww\./i.test(s) || /^\s{0,3}\[[^\]]+\]:\s*\S/m.test(s)) {
    return FAIL("external_link", "외부 링크는 허용되지 않습니다");
  }
  const tags = s.match(/<!--|<\/?[a-zA-Z][^>]*>?/g) ?? [];
  if (tags.some((t) => !/^<\/?u>$/.test(t))) return FAIL("raw_html", "원시 HTML 은 허용되지 않습니다 (<u> 만 가능)");
  return { ok: true };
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
