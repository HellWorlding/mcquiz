/**
 * C9. 마크다운 본문 점검 (D-022). 반입 검사(check)·미리보기·점검 스크립트가 쓰는 경고다 — 저장은 막지 않는다.
 * 순수 함수: 글자 규칙만 본다. "화면에서 글자가 달라지는지"(파서로 그려 보기)는 infrastructure 의 markdown-probe 가 판정한다.
 *
 * 화면 규칙(D-022): GFM 표·목록·굵게, 코드 울타리, 수식은 `$$…$$`(단일 `$` 는 수식 아님), mermaid 블록, raw HTML 은 글자로.
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const PIPE_ROW = /^\s*\|.*\|\s*$/;
const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const LIST_STAR = /^(\s*)\*(\s+)/;
const STAR_RULE = /^\s*(\*\s*){3,}$/;

export const MARKDOWN_WARNINGS = {
  fence: "코드 울타리(```)가 닫히지 않았습니다 — 아래 글이 모두 코드로 보입니다.",
  math: "수식 기호 $$ 의 짝이 맞지 않습니다 — 수식은 $$…$$ 로 감쌉니다 (단일 $ 는 수식이 아님).",
  table: "표에 머리 구분선(|---|)이 없습니다 — 화면에서 자동으로 보정하지만 둘째 줄에 |---|---| 를 넣어 주세요.",
  star: "한 문단에 * 가 홀수 개입니다 — 기울임·굵게가 어긋날 수 있습니다. 글자 * 는 \\* 로 쓰세요.",
  heading: "줄 머리의 # 는 제목이 됩니다 — 글자 # 로 쓰려면 \\# 로 쓰세요.",
  whitespace: "연속 공백이나 여러 빈 줄은 화면에서 하나로 접힙니다 — 간격이 뜻을 가지면 표·코드 울타리를 쓰거나 format 을 plain 으로 주세요.",
} as const;

/** 글자 수·줄 수를 유지한 채 구간을 fill(기본 공백)로 가린다 (줄바꿈은 남긴다) */
const blankWith = (fill: string) => (s: string) => s.replace(/[^\n]/g, fill);
const blank = blankWith(" ");

/**
 * 코드 울타리 안과 인라인 코드를 가린다. 닫히지 않은 울타리가 있으면 unclosed.
 * fill 을 주면 공백 대신 그 글자로 가리고 울타리 안 빈 줄도 채운다 (공백 검사가 코드 안 공백·빈 줄을 세지 않게)
 */
function maskCode(text: string, fill?: string): { masked: string; unclosed: boolean } {
  const hide = fill ? (s: string) => fill + blankWith(fill)(s) : blank;
  const out: string[] = [];
  let open: { ch: string; len: number } | null = null;
  for (const line of text.split("\n")) {
    const m = FENCE.exec(line);
    if (open) {
      out.push(hide(line));
      if (m && m[1][0] === open.ch && m[1].length >= open.len && m[2].trim() === "") open = null;
      continue;
    }
    if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
      open = { ch: m[1][0], len: m[1].length };
      out.push(hide(line));
      continue;
    }
    out.push(line.replace(/(`+)[^`]*?\1/g, hide));
  }
  return { masked: out.join("\n"), unclosed: open !== null };
}

/** `$$…$$` 를 앞에서부터 짝지어 가린다. 짝이 남으면 unpaired */
function maskMath(text: string): { masked: string; unpaired: boolean } {
  const at: number[] = [];
  const re = /(?<!\\)\$\$/g;
  for (let m = re.exec(text); m; m = re.exec(text)) at.push(m.index);
  let masked = text;
  for (let i = 0; i + 1 < at.length; i += 2) {
    const [a, b] = [at[i], at[i + 1] + 2];
    masked = masked.slice(0, a) + blank(masked.slice(a, b)) + masked.slice(b);
  }
  return { masked, unpaired: at.length % 2 === 1 };
}

/** 본문 한 덩어리(질문·선지·해설 하나)의 마크다운 경고. 없으면 [] */
export function lintMarkdown(text: string): string[] {
  if (!text) return [];
  const warnings = new Set<string>();
  const code = maskCode(text.replace(/\r\n?/g, "\n"));
  if (code.unclosed) warnings.add(MARKDOWN_WARNINGS.fence);
  const math = maskMath(code.masked);
  if (math.unpaired) warnings.add(MARKDOWN_WARNINGS.math);
  const lines = math.masked.split("\n");

  // 표: | 로 시작하고 | 로 끝나는 줄이 2줄 이상 이어진 덩어리. 둘째 줄이 구분선이어야 한다
  // (화면의 자동 보정 normalizeLooseTables 와 같은 기준 — 한 줄짜리는 표로 보지 않는다)
  const isRow = (l: string | undefined) => l !== undefined && PIPE_ROW.test(l);
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i]) || isRow(lines[i - 1]) || !isRow(lines[i + 1])) continue;
    if (!DELIMITER_ROW.test(lines[i + 1])) warnings.add(MARKDOWN_WARNINGS.table);
  }

  if (lines.some((l) => HEADING.test(l))) warnings.add(MARKDOWN_WARNINGS.heading);
  if (collapsesWhitespace(text)) warnings.add(MARKDOWN_WARNINGS.whitespace);

  // * 개수: 빈 줄로 나눈 문단마다. 목록 머리 * 와 구분선 *** 와 이스케이프 \* 는 세지 않는다
  let para: string[] = [];
  const flush = () => {
    const stars = para
      .filter((l) => !STAR_RULE.test(l))
      .map((l) => l.replace(LIST_STAR, "$1$2").replace(/\\\*/g, ""))
      .join("\n")
      .match(/\*/g)?.length ?? 0;
    if (stars % 2 === 1) warnings.add(MARKDOWN_WARNINGS.star);
    para = [];
  };
  for (const l of lines) {
    if (l.trim() === "") flush();
    else para.push(l);
  }
  flush();

  return [...warnings];
}

const LIST_HEAD = /^\s*([-*+]|\d+[.)])\s+/;
const INDENTED = /^( {4,}|\t)/;

/**
 * 화면에서 접히는 공백 (경고만 — 깨짐 아님): 글자 사이 연속 공백 2칸 이상, 또는 빈 줄 2줄 이상 연속.
 * 코드(울타리·인라인)·수식 안, 표 줄, 4칸 들여쓴 줄, 목록 머리 뒤 공백, 줄 끝 공백(줄바꿈 표시)은 보지 않는다.
 */
function collapsesWhitespace(text: string): boolean {
  const code = maskCode(text.replace(/\r\n?/g, "\n"), "x");
  const at: number[] = [];
  const re = /(?<!\\)\$\$/g;
  for (let m = re.exec(code.masked); m; m = re.exec(code.masked)) at.push(m.index);
  let masked = code.masked;
  for (let i = 0; i + 1 < at.length; i += 2) masked = masked.slice(0, at[i]) + blankWith("x")(masked.slice(at[i], at[i + 1] + 2)) + masked.slice(at[i + 1] + 2);
  let empty = 0;
  for (const line of masked.split("\n")) {
    if (line.trim() === "") {
      if (++empty >= 2) return true;
      continue;
    }
    empty = 0;
    if (PIPE_ROW.test(line) || INDENTED.test(line)) continue;
    if (/\S[ \t]{2,}\S/.test(line.replace(LIST_HEAD, ""))) return true;
  }
  return false;
}

const CODE_START = /^(def |class |for \(|while \(|SELECT |FROM |#include|public |return |printf\(|int main)/;

/** 코드 줄 후보: ; { } 로 끝나거나, 코드 머리말로 시작하거나, 4칸(또는 탭) 이상 들여쓴 줄 */
function looksLikeCodeLine(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  return /[;{}]$/.test(t) || CODE_START.test(t) || /^( {4,}|\t)/.test(line);
}

/**
 * 코드처럼 보이는데 ``` 울타리가 없는 본문 (D-022 점검, 종류 code_unfenced). 울타리 안은 보지 않는다.
 * 코드 줄 후보가 2줄 이상 이어지면 true. 자동으로 감싸지 않는다 — 목록만 보고 사람이 고친다.
 */
export function looksLikeUnfencedCode(text: string): boolean {
  if (!text) return false;
  const lines: string[] = [];
  let open: { ch: string; len: number } | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const m = FENCE.exec(line);
    if (open) {
      if (m && m[1][0] === open.ch && m[1].length >= open.len && m[2].trim() === "") open = null;
      lines.push("");
      continue;
    }
    if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
      open = { ch: m[1][0], len: m[1].length };
      lines.push("");
      continue;
    }
    lines.push(line);
  }
  let run = 0;
  for (const l of lines) {
    run = looksLikeCodeLine(l) ? run + 1 : 0;
    if (run >= 2) return true;
  }
  return false;
}

export type MarkdownBodies = { prompt: string; choices: { text: string; explanation: string | null }[]; explanation: string | null; hint?: string | null };

/** 문항의 본문 자리들: 질문 → 선지 n → 선지 n 해설 → 해설 → 힌트 (빈 자리는 뺀다) */
export function bodyPlaces(q: MarkdownBodies): { place: string; text: string }[] {
  const out: { place: string; text: string }[] = [];
  const add = (place: string, text: string | null | undefined) => {
    if (text) out.push({ place, text });
  };
  add("질문", q.prompt);
  q.choices.forEach((c, i) => {
    add(`선지 ${i + 1}`, c.text);
    add(`선지 ${i + 1} 해설`, c.explanation);
  });
  add("해설", q.explanation);
  add("힌트", q.hint);
  return out;
}

/**
 * 문항 하나의 본문(질문·선지·선지 해설·해설·힌트) 경고에 자리 이름을 붙여 돌려준다.
 * 예: "질문: 표에 머리 구분선…", "선지 2: …", "선지 2 해설: …", "해설: …"
 */
export function lintQuestionMarkdown(q: MarkdownBodies): string[] {
  return bodyPlaces(q).flatMap(({ place, text }) => lintMarkdown(text).map((w) => `${place}: ${w}`));
}

/** 한 줄로 줄인 앞 n 글자 (점검 보고용) */
export function excerpt(text: string, n = 80): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n)}…` : one;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 점검에서 "깨짐" 으로 나온 문항을 format='plain' 으로 바꾸는 SQL (D-022 안전한 자동 수정).
 * 글자는 바꾸지 않는다 — 되돌리기는 같은 id 를 'markdown' 으로. 실행은 사람이 한다 (psql / SQL Editor).
 * id 는 UUID 만 받는다 (SQL 에 그대로 들어가므로). UUID 가 아닌 값이 있으면 null.
 */
export function plainFormatSql(ids: string[], header: string[] = []): string | null {
  const uniq = [...new Set(ids)];
  if (uniq.some((id) => !UUID.test(id))) return null;
  const list = uniq.map((id) => `  '${id.toLowerCase()}'`).join(",\n");
  const L: string[] = [];
  L.push("-- 문항 본문 형식 점검 (D-022): 마크다운으로 그리면 글자가 달라지는 문항을 plain(글자 그대로)으로 바꾼다.");
  // 머리 줄에 줄바꿈이 있으면(과목 이름 등) 다음 줄이 주석 밖 SQL 이 되므로 공백으로 바꾼다
  for (const h of header) L.push(`-- ${h.replace(/[\r\n\u2028\u2029]+/g, " ")}`);
  L.push(`-- 대상 ${uniq.length}문항. 본문 글자는 바꾸지 않는다.`);
  if (uniq.length === 0) {
    L.push("-- 바꿀 문항이 없습니다.");
    return L.join("\n") + "\n";
  }
  L.push("-- 되돌리기: 아래 update 의 'plain' 을 'markdown' 으로, where 의 format = 'markdown' 을 'plain' 으로 바꿔 실행한다.");
  L.push("begin;");
  L.push(`update catalog.questions set format = 'plain'\nwhere format = 'markdown' and id in (\n${list}\n);`);
  L.push("commit;");
  return L.join("\n") + "\n";
}
