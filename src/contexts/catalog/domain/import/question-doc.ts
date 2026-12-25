/**
 * 문항 마크다운 문서 (QuestionDoc, D-023) — 노션·옵시디언에서 쓴 그대로 반입하고, 내보내기도 같은 모양으로 만든다 (순수).
 *
 *   # <과목>                ← 선택. 반입 때는 무시 (과목은 화면·도구 인자)
 *   ## <단원 경로>           ← `3장 > 2절` 처럼 `>` 로 계층. `##` 만 쓰면 단원 없음. 줄바꿈·`>`·앞뒤 공백이 든 요소는 `"…"`
 *   ### 7.                  ← 문항 시작 (원래 번호, 선택). `### 7. 제목` 의 제목은 질문문 첫 문단이 된다
 *   질문문 (자유 마크다운)
 *   - [ ] 선지 / - [x] 정답  ← 줄 머리의 연속한 체크박스 목록 = 선지(2~10개). 이어 줄은 들여쓴다. [x] 가 여러 개면 복수 정답 (MA20)
 *   문항 해설 (선지 목록 다음부터 첫 `n)` 줄까지)
 *   n) 선지 n 해설
 *   > 메타: 난이도 3 · 배점 2.5 · 태그 #a #b · 주제 … · 함정 scope_change · 검토필요 · format plain · 정답수 2(대조값, 출력하지 않음)
 *   > 힌트: 첫 줄          ← 선택. 이어지는 `>` 줄까지 여러 줄
 *   ## 풀이 기록             ← 이 절부터 끝까지는 읽지 않는다 (내보내기의 학습 기록)
 *
 * 코드 울타리(``` · ~~~)와 `$$` 블록 안은 해석하지 않는다. 블록을 여는 줄은 줄 머리 표시(들여쓰기 · `n)` · `- [ ]`)를
 * 모두 뗀 뒤 판정한다 (`- [ ] 2) ```` 도 연다 — 파서·출력기가 같은 함수 opener 를 쓴다). 닫히지 않은 블록은 문서 경고.
 * 출력기는 본문 조각 안에서 닫히지 않은 블록의 시작 줄을 줄 머리 표시 뒤 `\` 로 막아(`\~~~` · `- [ ] \```` — 블록을 열지 않는다) 원문 그대로 쓴다.
 * 본문 줄이 구조 표시와 겹치면 출력기가 앞에 `\` 를 붙이고 파서가 하나를 떼어 낸다:
 *   `\###` · `\- [ ]` · `2\)` · `\> 메타:` (어디서든), 해설 첫 줄의 들여쓰기 `\  ` (선지 이어 줄로 읽히지 않게),
 *   해설 끝 줄의 구분선 `\---` (문항 사이 구분선으로 지워지지 않게), 단원 `## \풀이 기록`.
 * 왕복 불변식 R1: toQuestionDoc → parseQuestionDoc 은 같은 문항을 돌려준다.
 */
import { answerList } from "../answer";
import { MAX_CHOICES, MIN_CHOICES, parseQuestionFormat } from "../question";
import type { QuestionFormat } from "../types";
import { TRAP_LABELS, TRAP_TYPES } from "@/shared/labels";
import { emptyQuestion, type OptionalField, type ParsedChoice, type ParsedQuestion, type ParseResult } from "./types";

/** 내보내기 끝의 학습 기록 절 이름. 파서는 `## 풀이 기록` 부터 끝까지 무시한다 (learning 내보내기와 공유) */
export const QUESTION_DOC_RECORD_HEADING = "풀이 기록";

/** 한 문서에서 읽는 문항 상한 기본값 (화면·CLI). 넘으면 더 읽지 않고 오류 (MCP 는 더 작은 값을 넘긴다) */
export const QUESTION_DOC_MAX_QUESTIONS = 500;

type Difficulty = NonNullable<ParsedQuestion["difficulty"]>;

/** 출력기가 받는 문항 (ParsedQuestion 의 일부) */
export type QuestionDocItem = {
  no: number | null;
  unitPath: string[] | null;
  prompt: string;
  choices: ParsedChoice[];
  /** 정답 선지 번호 (1부터). 목록이면 정답 선지마다 [x] (복수 정답) */
  correct: number | readonly number[] | null;
  explanation: string | null;
  difficulty: Difficulty | null;
  tags: string[];
  needsReview?: boolean;
  format?: QuestionFormat;
  /** 세부 주제 (메타 `주제`) */
  topic?: string | null;
  /** 힌트 (`> 힌트:` 블록, 여러 줄) */
  hint?: string | null;
  /** 함정 유형 코드 (메타 `함정`) */
  trapTypes?: string[];
  /** 배점 (메타 `배점`, 0 초과 100 이하) */
  points?: number | null;
};

export type QuestionDocResult = ParseResult & {
  /** `# 과목` 줄 (반입에는 쓰지 않는다) */
  subject: string | null;
  /** 문항 상한을 넘어 멈췄을 때 마지막으로 읽은 줄 (1부터). 그 뒤 줄은 읽지 않았다 */
  stoppedAtLine?: number;
};

export type QuestionDocOptions = {
  /** 이 수를 넘는 문항이 나오면 더 읽지 않고 error 를 돌려준다 (기본 QUESTION_DOC_MAX_QUESTIONS) */
  maxQuestions?: number;
};

// ---- 줄 문법 ----

const ITEM = /^[-*+] \[( |x|X)\](?:[ \t]+(.*)|[ \t]*)$/;
const HEADING = /^(#{1,3})(?:[ \t]+(.*))?$/;
const CHOICE_EXPL = /^(\d{1,2})\)(?:[ \t]+(.*)|[ \t]*)$/;
const META = /^>[ \t]*메타[ \t]*[:：](.*)$/;
const HINT = /^>[ \t]*힌트[ \t]*[:：][ \t]?(.*)$/;
const QUOTE = /^>[ \t]?(.*)$/;
const RECORD = new RegExp(`^##[ \\t]+${QUESTION_DOC_RECORD_HEADING}[ \\t]*$`);
const RULE_SRC = "(?:-{3,}|\\*{3,}|_{3,})[ \\t]*$";
const RULE = new RegExp(`^${RULE_SRC}`);
const INDENTED = /^[ \t]/;

/** 줄 머리 표시 하나: 들여쓰기 · `n)` · `- [ ]` · 이스케이프 `\`+공백 (sticky — 반복해서 뗀다) */
const LINE_MARK = /[ \t]+|\d{1,2}\\*\)(?=[ \t]|$)|\\*[-*+] \[[ xX]\](?=[ \t]|$)|\\+(?=[ \t])/y;
const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;

/** 줄 머리 표시를 모두 뗀 위치 */
function markEnd(line: string): number {
  let i = 0;
  for (;;) {
    LINE_MARK.lastIndex = i;
    if (!LINE_MARK.exec(line)) return i;
    i = LINE_MARK.lastIndex;
  }
}

const count = (s: string, sub: string) => s.split(sub).length - 1;

/** 줄이 블록을 여는가: 울타리 문자열(``` · ~~~) 또는 "$$", 아니면 null. 파서·출력기가 모두 이 함수로 판정한다 (B1) */
function opener(line: string): string | null {
  const body = line.slice(markEnd(line));
  const f = FENCE_OPEN.exec(body);
  if (f && !(f[1][0] === "`" && f[2].includes("`"))) return f[1];
  if (body.startsWith("$$") && count(body, "$$") % 2 === 1) return "$$";
  return null;
}

/** 끝까지 열린 블록: open 은 opener 값, line 은 연 줄(0부터) */
type ScanEnd = { open: string | null; line: number };

/**
 * 줄을 하나씩 받아 "블록 안(해석하지 않음)" 인지 돌려준다 (앞 줄들만 보고 정해진다 — 문서를 끝까지 읽지 않아도 된다).
 * 블록을 여는 줄 자체는 false (그 줄의 `n)`·`- [ ]` 는 표시로 읽는다).
 */
function blockScanner(): { next: (line: string) => boolean; end: () => ScanEnd } {
  let open: string | null = null;
  let at = -1;
  let i = -1;
  return {
    next(line) {
      i++;
      if (open === "$$") {
        if (line.includes("$$")) open = null;
        return true;
      }
      if (open) {
        const m = FENCE_CLOSE.exec(line);
        if (m && m[1][0] === open[0] && m[1].length >= open.length) open = null;
        return true;
      }
      open = opener(line);
      if (open) at = i;
      return false;
    },
    end: () => ({ open, line: at }),
  };
}

/** 줄마다 블록 안인지 (조각·출력 검사용 — 이미 나눈 줄 배열) */
function scanOpaque(lines: readonly string[]): { opaque: boolean[]; end: ScanEnd } {
  const s = blockScanner();
  const opaque = lines.map((l) => s.next(l));
  return { opaque, end: s.end() };
}

// ---- 이스케이프 (본문 줄이 구조 표시와 겹칠 때) ----

/** test: 출력기가 막아야 하는 줄 · strip: 파서가 `\` 하나를 떼는 줄 */
type Escape = { test: RegExp; add: (l: string) => string; strip: RegExp; remove: (l: string) => string };
const addSlash = (l: string) => `\\${l}`;
const dropSlash = (l: string) => l.slice(1);
const leading = (re: string): Escape => ({ test: new RegExp(`^\\\\*${re}`), add: addSlash, strip: new RegExp(`^\\\\+${re}`), remove: dropSlash });
const ESC_HEADING = leading("#{1,3}(?:[ \\t]|$)");
const ESC_ITEM = leading("[-*+] \\[[ xX]\\](?:[ \\t]|$)");
const ESC_META = leading(">[ \\t]*(?:메타|힌트)[ \\t]*[:：]");
/**
 * 힌트 블록의 이어 줄(`> ` 뒤)이 메타·힌트 표시처럼 보일 때 (앞에 공백이 있어도 — `>   메타:` 도 메타 줄이다).
 * 출력기는 인용 접두 바로 뒤에 `\` 를 넣고(`> \  메타:`), 파서는 `\` 뒤 선택 공백 + `메타:`·`힌트:` 인 줄에서 `\` 하나를 뗀다.
 */
const HINT_MARK = "[ \\t]*(?:메타|힌트)[ \\t]*[:：]";
const ESC_HINT_BODY: Escape = { test: new RegExp(`^\\\\*${HINT_MARK}`), add: addSlash, strip: new RegExp(`^\\\\+${HINT_MARK}`), remove: dropSlash };
const ESC_CHOICE_EXPL: Escape = {
  test: /^\d{1,2}\\*\)(?:[ \t]|$)/,
  add: (l) => l.replace(/^(\d{1,2})/, "$1\\"),
  strip: /^\d{1,2}\\+\)(?:[ \t]|$)/,
  remove: (l) => l.replace(/^(\d{1,2})\\/, "$1"),
};
/** 위치에 따라서만 막는 표시 (test 는 그 위치에서만, 이미 `\` 가 붙은 줄은 어디서든 하나 더 붙인다) */
const ESC_INDENT: Escape = { test: INDENTED, add: addSlash, strip: /^\\+[ \t]/, remove: dropSlash };
const ESC_RULE: Escape = { test: RULE, add: addSlash, strip: new RegExp(`^\\\\+${RULE_SRC}`), remove: dropSlash };
const PROMPT_ESC = [ESC_HEADING, ESC_ITEM];
const EXPL_ESC = [ESC_HEADING, ESC_ITEM, ESC_CHOICE_EXPL, ESC_META];
const EXPL_POS_ESC = [ESC_INDENT, ESC_RULE];
/** 파서가 해설 줄에서 떼는 것 */
const EXPL_UNESC = [...EXPL_ESC, ...EXPL_POS_ESC];

function unescapeLine(line: string, set: readonly Escape[]): string {
  for (const e of set) if (e.strip.test(line)) return e.remove(line);
  return line;
}

/** 줄 머리 표시 뒤가 `\` + 울타리·`$$` 인 줄 (블록을 열지 않는다). 파서는 그 `\` 하나를 뗀다 */
const FENCE_ESCAPED = /^\\+(?:`{3,}|~{3,}|\$\$)/;
const isFenceEscaped = (l: string) => FENCE_ESCAPED.test(l.slice(markEnd(l)));
/** 줄 머리 표시 뒤에 `\` 를 넣는다 (닫히지 않은 블록 시작 줄 · 이미 막힌 줄) */
function fenceEscape(l: string): string {
  const i = markEnd(l);
  return `${l.slice(0, i)}\\${l.slice(i)}`;
}
/** 블록 밖 본문 줄: 막힌 울타리·`$$` 줄의 `\` 하나를 뗀다 */
function fenceUnescape(l: string): string {
  const i = markEnd(l);
  return FENCE_ESCAPED.test(l.slice(i)) ? l.slice(0, i) + l.slice(i + 1) : l;
}

// ---- 공통 ----

const toLines = (s: string) => s.replace(/\r\n?/g, "\n").split("\n");

/** toLines 와 같은 줄을 앞에서부터 하나씩 (문서 전체를 먼저 나누지 않는다 — S7) */
function* eachLine(s: string): Generator<string> {
  const re = /\r\n?|\n/g;
  let at = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    yield s.slice(at, m.index);
    at = re.lastIndex;
  }
  yield s.slice(at);
}

/** 앞뒤 빈 줄을 떼고 끝 공백을 지운다 (첫 줄의 들여쓰기는 남긴다) */
function block(lines: readonly string[]): string {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b).join("\n").trimEnd();
}

const DIFFICULTY_LEVELS: Difficulty[] = ["easy", "medium", "hard", "very_hard"];
/** 난이도 낱말 (Map — `constructor` 같은 상속 키가 값으로 통과하지 않게) */
const DIFFICULTY_WORDS = new Map<string, Difficulty>([
  ["easy", "easy"], ["medium", "medium"], ["hard", "hard"], ["very_hard", "very_hard"], ["very hard", "very_hard"], ["veryhard", "very_hard"],
  ["하", "easy"], ["쉬움", "easy"], ["중", "medium"], ["보통", "medium"], ["상", "hard"], ["어려움", "hard"], ["최상", "very_hard"], ["매우어려움", "very_hard"], ["매우 어려움", "very_hard"],
]);

/** 난이도 값: 1~4 · easy/medium/hard/very_hard · 하/중/상/최상 */
export function difficultyFromDoc(raw: string): Difficulty | null {
  const v = raw.trim().toLowerCase();
  if (/^[1-4]$/.test(v)) return DIFFICULTY_LEVELS[+v - 1];
  return DIFFICULTY_WORDS.get(v) ?? null;
}

/** 난이도를 문서에 쓰는 값 (1~4) */
export const difficultyToDoc = (d: Difficulty) => DIFFICULTY_LEVELS.indexOf(d) + 1;

// ---- 따옴표 값 (`"…"`, 안의 `"`·`\` 는 `\` 로, 줄바꿈·탭은 `\n`·`\r`·`\t` 로 막는다 — 메타 줄은 늘 한 물리 줄) ----

const QUOTED = /^"((?:[^"\\]|\\[\s\S])*)"$/;
const QUOTE_ESC: Record<string, string> = { "\n": "\\n", "\r": "\\r", "\t": "\\t", '"': '\\"', "\\": "\\\\" };
const QUOTE_UNESC: Record<string, string> = { n: "\n", r: "\r", t: "\t" };
const quote = (s: string) => `"${s.replace(/["\\\n\r\t]/g, (c) => QUOTE_ESC[c])}"`;
const unquote = (s: string) => s.replace(/\\([\s\S])/g, (_, c: string) => QUOTE_UNESC[c] ?? c);
/** 따옴표 없이 쓰면 안 되는 값: 구분자(`·` `,`)·따옴표·제어문자, 앞뒤 공백 */
const needsQuote = (s: string) => /[·,"\u0000-\u001f\u007f]/.test(s) || s !== s.trim();

/** 따옴표 밖의 구분자(한 글자)로 나눈다. 따옴표 안의 `\x` 는 한 글자로 본다 */
function splitOutsideQuotes(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted && ch === "\\" && i + 1 < s.length) {
      cur += ch + s[i + 1];
      i++;
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * 태그 값: `#a #"b, c"` (# 가 있으면 # 기준) 또는 `a, b`. 따옴표로 싼 태그는 앞뒤 공백·줄바꿈까지 그대로 두고
 * (빈 문자열 `#""` 만 버린다), 따옴표 없는 태그는 앞뒤 공백을 떼고 비면 버린다.
 */
function parseTags(value: string, out: string[]) {
  if (value.includes("#")) {
    for (const m of value.matchAll(/#"((?:[^"\\]|\\[\s\S])*)"|#([^\s#,]+)/g)) {
      const t = m[1] !== undefined ? unquote(m[1]) : m[2].trim();
      if (t) out.push(t);
    }
    return;
  }
  for (const t of value.split(",")) if (t.trim()) out.push(t.trim());
}

/** 태그를 문서에 쓰는 모양: `#태그`, 공백·쉼표·#·`·`·`"`·제어문자가 있으면 `#"태그"` (공백·줄바꿈만인 태그도 따옴표로, 빈 문자열만 쓰지 않는다) */
const formatTags = (tags: readonly string[]) =>
  tags
    .filter((t) => t !== "")
    .map((t) => (/[\s,#·"\u0000-\u001f\u007f]/.test(t) ? `#${quote(t)}` : `#${t}`))
    .join(" ");

// ---- 파서 ----

type Region = { explicit: boolean; head: number; start: number; end: number; no: number | null; title: string; unitPath: string[] | null };

const QUOTED_PART = /^"((?:[^"\\]|\\[\s\S])*)"[ \t]*(>|$)/;

/**
 * `## 3장 > 2절` 의 경로. 맨 앞 `\` 하나는 이스케이프 (`## \풀이 기록` = 단원 "풀이 기록"), `\>` 는 글자 >.
 * 요소 전체가 `"…"` 이면 따옴표 값 (`## "제1장\n보충" > 2절` — 줄바꿈·`>`·앞뒤 공백을 그대로, 메타의 따옴표 값과 같은 이스케이프).
 * 따옴표 없는 요소는 앞뒤 공백을 떼고 비면 버린다.
 */
function parseUnitPath(text: string): string[] | null {
  const s = text.startsWith("\\") ? text.slice(1) : text;
  const parts: string[] = [];
  let i = 0;
  for (;;) {
    let j = i;
    while (s[j] === " " || s[j] === "\t") j++;
    const q = s[j] === '"' ? QUOTED_PART.exec(s.slice(j)) : null;
    if (q) {
      const v = unquote(q[1]);
      if (v) parts.push(v);
      if (!q[2]) break;
      i = j + q[0].length;
      continue;
    }
    let k = j;
    while (k < s.length && !(s[k] === ">" && s[k - 1] !== "\\")) k++;
    const v = s.slice(i, k).replace(/\\>/g, ">").trim();
    if (v) parts.push(v);
    if (k >= s.length) break;
    i = k + 1;
  }
  return parts.length ? parts : null;
}

function parseNumberHeading(text: string): { no: number | null; title: string } {
  const m = /^(\d{1,9})[ \t]*(?:[.)]|번)?(?:[ \t]+(.*))?$/.exec(text);
  if (!m) return { no: null, title: text };
  return { no: +m[1], title: (m[2] ?? "").trim() };
}

const TRAP_BY_LABEL = new Map(Object.entries(TRAP_LABELS).map(([code, label]) => [label, code]));

/** 배점을 다시 읽을 수 있는 소수 표기로 (지수 표기 금지: 1e-7 → 0.0000001) */
export function pointsText(p: number): string {
  const s = String(p);
  return s.includes("e") ? p.toFixed(12).replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** 배점 값: 0 초과 100 이하의 수 (소수 가능). 아니면 null */
export function pointsFromDoc(raw: string): number | null {
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return null;
  const n = +raw;
  return n > 0 && n <= 100 ? n : null;
}

const ANSWER_COUNT_KEYS = new Set(["정답수", "answer_count"]);
const META_KEYS = new Set([...ANSWER_COUNT_KEYS, "난이도", "difficulty", "배점", "points", "태그", "tags", "tag", "format", "형식", "주제", "topic", "함정", "traps", "trap_types", "힌트", "hint"]);
const TRAP_KEYS = new Set(["함정", "traps", "trap_types"]);
const REVIEW = /^(?:검토[ \t]*필요|needs_review)(?:[ \t]+(.*))?$/i;
const keyOf = (item: string) => (/^(\S+)/.exec(item)?.[1] ?? "").toLowerCase();
const valueOf = (item: string) => item.replace(/^\S+[ \t]*/, "");
const isKey = (frag: string) => REVIEW.test(frag) || META_KEYS.has(keyOf(frag));

/** 값이 자유 글인 키 — 붙은 `·` 가 값의 일부일 수 있다. 난이도·배점·format·검토필요는 값이 정해져 있어 `·` 뒤를 늘 새 항목으로 본다 */
const FREE_TEXT_KEYS = new Set(["주제", "topic", "태그", "tags", "tag", "힌트", "hint", "함정", "traps", "trap_types"]);
const TAG_KEYS = new Set(["태그", "tags", "tag"]);

/**
 * `> 메타:` 뒤를 항목으로 나눈다 (I4·S5·T-053). 구분자는 따옴표 밖의 `·` 와 `,`:
 *  - 양쪽에 공백이 있는 ` · ` 는 늘 항목을 나눈다 (출력기가 쓰는 정식 구분자. 모르는 키는 경고로 드러난다).
 *    단 함정 항목 뒤에서 한글 라벨을 이루면(`범위 확대 · 축소`) 다시 붙인다
 *  - 공백 없이 붙은 `·` 는 앞 항목이 자유 글 키(주제·태그·힌트·함정)이고 뒤가 아는 키로 시작하지 않을 때만 앞 값에 붙는다 —
 *    `주제 정규화·정칙화`, `태그 #a·b`, `함정 범위 확대·축소`. 태그 항목에 `#` 조각을 붙일 때는 `·` 대신 공백으로 잇는다(`#a·#b` = 태그 a, b)
 *  - `,` 뒤가 아는 키면 거기서도 나뉘고, 아니면 앞 값에 붙는다 (`태그 a, b`). 함정 항목 뒤의 `,` 는 코드 목록이라 나누지 않는다
 * 이어 붙일 때 원문 공백·빈 조각은 그대로 둔다(값은 쓰는 쪽에서 trim). 출력기는 `·`·`,` 가 든 주제·태그를 따옴표로 싸므로 왕복(R1)은 그대로다.
 */
function metaItems(content: string): string[] {
  const items: string[] = [];
  let cur: string | null = null;
  let prevPart = "";
  const append = (sep: string, frag: string) => {
    cur = `${cur}${sep}${frag}`;
    items[items.length - 1] = cur;
  };
  for (const part of splitOutsideQuotes(content, "·")) {
    const spaced = /\s$/.test(prevPart) && /^\s/.test(part);
    prevPart = part;
    let sep = "·";
    for (const frag of splitOutsideQuotes(part, ",")) {
      const t = frag.trim();
      // cur 은 원문 공백을 품은 조각이므로 키·값을 볼 때는 trim 한다
      const key = cur === null ? "" : keyOf(cur.trim());
      let joins = false;
      if (cur !== null) {
        if (sep === "·") {
          if (spaced) {
            // ` · ` 는 늘 나눈다. 함정 라벨(`범위 확대 · 축소`)만 예외
            const prev = valueOf(cur.trim()).split(",").pop()!.trim();
            joins = TRAP_KEYS.has(key) && TRAP_BY_LABEL.has(`${prev}·${t.split(",")[0].trim()}`);
          } else joins = FREE_TEXT_KEYS.has(key) && (t === "" || !isKey(t));
        } else joins = TRAP_KEYS.has(key) || t === "" || !isKey(t);
      }
      if (joins) append(sep === "·" && TAG_KEYS.has(key) && t.startsWith("#") ? " " : sep, frag);
      else if (t) {
        cur = frag;
        items.push(cur);
      }
      sep = ",";
    }
  }
  return items;
}

const given = (q: ParsedQuestion, f: OptionalField) => {
  q.given ??= [];
  if (!q.given.includes(f)) q.given.push(f);
};

type AddHint = (text: string, lineNo: number) => void;

/** `> 메타:` 뒤. 키: 난이도 · 배점 · 태그 · 주제 · 함정 · 힌트(한 줄) · 검토필요 · format. 순서 무관 */
function applyMeta(q: ParsedQuestion, content: string, lineNo: number, addHint: AddHint) {
  for (const raw of metaItems(content).map((i) => i.trim()).filter(Boolean)) {
    const rv = REVIEW.exec(raw);
    if (rv) {
      const v = rv[1]?.trim().toLowerCase();
      q.needsReview = !v || !["false", "no", "아니오", "아니요", "없음", "0"].includes(v);
      continue;
    }
    const key = keyOf(raw);
    const value = valueOf(raw).trim();
    if (key === "난이도" || key === "difficulty") {
      const d = difficultyFromDoc(value);
      if (d) {
        q.difficulty = d;
        given(q, "difficulty");
      } else q.warnings.push(`${lineNo}번째 줄: 난이도 "${value}" 를 알 수 없어 무시했습니다 — 덮어쓰기면 기존 값 유지 (1~4, easy/medium/hard/very_hard, 하/중/상/최상).`);
    } else if (key === "배점" || key === "points") {
      const p = pointsFromDoc(value);
      if (p !== null) {
        q.points = p;
        given(q, "points");
      } else q.warnings.push(`${lineNo}번째 줄: 배점 "${value}" 를 알 수 없어 무시했습니다 — 덮어쓰기면 기존 값 유지 (0 초과 100 이하의 수, 예: 2.5).`);
    } else if (key === "태그" || key === "tags" || key === "tag") {
      parseTags(value, q.tags);
      given(q, "tags");
    } else if (key === "주제" || key === "topic") {
      const m = QUOTED.exec(value);
      // 따옴표로 싼 주제는 앞뒤 공백·줄바꿈을 그대로 둔다 (빈 문자열만 null). 따옴표 없는 값은 이미 trim 됨
      q.topic = (m ? unquote(m[1]) : value) || null;
      given(q, "topic");
    } else if (key === "힌트" || key === "hint") {
      addHint(value, lineNo);
    } else if (TRAP_KEYS.has(key)) {
      // 모르는 코드는 난이도·format 처럼 버리고 경고한다. 하나도 못 읽었으면 given 에서 빼 덮어쓰기 때 기존 값을 둔다 (빈 값은 지움)
      let known = 0;
      let unknown = 0;
      for (const x of value.split(",")) {
        // 라벨 안의 `·` 둘레 공백은 무시한다 (`범위 확대 · 축소` = `범위 확대·축소`)
        const t = x.trim().replace(/\s*·\s*/g, "·");
        if (!t) continue;
        const code = TRAP_TYPES.includes(t) ? t : TRAP_BY_LABEL.get(t);
        // `reversal·scope_change` 처럼 쉼표 대신 `·` 로 이은 코드 목록도 받는다 (모두 아는 코드일 때만)
        const dotted = !code && t.includes("·") ? t.split("·").map((x) => x.trim()).map((x) => (TRAP_TYPES.includes(x) ? x : TRAP_BY_LABEL.get(x))) : null;
        if (code) {
          q.trapTypes.push(code);
          known++;
        } else if (dotted && dotted.length > 1 && dotted.every((x): x is string => typeof x === "string")) {
          q.trapTypes.push(...dotted);
          known += dotted.length;
        } else {
          unknown++;
          q.warnings.push(`${lineNo}번째 줄: 함정 유형 "${t}" 는 알려진 코드가 아니라 무시했습니다 (${TRAP_TYPES.join(", ")} 또는 한글 라벨).`);
        }
      }
      if (known > 0 || unknown === 0) given(q, "trapTypes");
    } else if (ANSWER_COUNT_KEYS.has(key)) {
      // 정답 수 대조값: 검사가 [x] 개수와 맞춘다 (다르면 그 문항 오류)
      if (/^\d{1,2}$/.test(value) && +value >= 1) q.answerCount = +value;
      else q.warnings.push(`${lineNo}번째 줄: 정답수 "${value}" 를 알 수 없어 무시했습니다 (1 이상의 수).`);
    } else if (key === "format" || key === "형식") {
      const f = parseQuestionFormat(value);
      if (!value) q.warnings.push(`${lineNo}번째 줄: format 값이 비어 있어 무시했습니다 ("markdown" 또는 "plain" — 새 문항은 markdown, 덮어쓰기면 기존 값 유지).`);
      else if (f.ok) q.format = f.value;
      else q.warnings.push(`${lineNo}번째 줄: format 은 "markdown" 또는 "plain" 이어야 합니다 ("${value}" 는 무시 — 새 문항은 markdown, 덮어쓰기면 기존 값 유지).`);
    } else {
      q.warnings.push(`${lineNo}번째 줄: 메타 항목 "${raw}" 를 알 수 없어 무시했습니다 (난이도·배점·태그·주제·함정·힌트·검토필요·format).`);
    }
  }
}

function parseRegion(lines: readonly string[], opaque: readonly boolean[], r: Region): ParsedQuestion | null {
  const at = (i: number) => i + 1; // 줄 번호 (1부터)
  let first = -1;
  for (let i = r.start; i < r.end; i++)
    if (!opaque[i] && ITEM.test(lines[i])) {
      first = i;
      break;
    }
  if (first < 0 && !r.explicit) return null;

  const q = emptyQuestion(r.no);
  q.unitPath = r.unitPath;
  q.needsReview = false;
  // format 은 메타에 있을 때만 정한다 (I3: 새 문항은 DB 기본 markdown, 덮어쓰기는 기존 값 유지)
  q.given = [];
  let hints = 0;
  const addHint: AddHint = (text, lineNo) => {
    const t = text.trim() ? text : "";
    if (hints++ > 0) {
      q.warnings.push(`${lineNo}번째 줄: 힌트가 둘 이상입니다. 이어 붙였습니다.`);
      q.hint = [q.hint, t].filter(Boolean).join("\n\n") || null;
    } else q.hint = t || null;
    given(q, "hint");
  };

  const promptEnd = first < 0 ? r.end : first;
  const body = block(lines.slice(r.start, promptEnd).map((l, k) => (opaque[r.start + k] ? l : unescapeLine(fenceUnescape(l), PROMPT_ESC))));
  // I5. `### 7. 제목` 의 제목은 질문문 첫 문단 (본문이 없으면 제목이 질문문)
  q.prompt = r.title ? (body ? `${r.title}\n\n${body}` : r.title) : body;
  if (first < 0) {
    q.warnings.push(`${at(r.head)}번째 줄: 선지(줄 머리의 체크박스 목록 \`- [ ]\`)가 없습니다.`);
    finishQuestion(q);
    return q;
  }

  // 선지: 줄 머리의 체크박스 항목 + 들여쓴 이어 줄 (빈 줄 다음에 들여쓴 줄·항목이 오면 목록이 이어진다)
  const items: { lines: string[]; checked: boolean; line: number }[] = [];
  let j = first;
  while (j < r.end) {
    const line = lines[j];
    const m = opaque[j] ? null : ITEM.exec(line);
    if (m) {
      items.push({ lines: [fenceUnescape(m[2] ?? "")], checked: m[1] !== " ", line: j });
      j++;
      continue;
    }
    if (opaque[j] || (INDENTED.test(line) && line.trim())) {
      const cont = line.startsWith("\t") ? line.slice(1) : line.replace(/^ {1,2}/, "");
      items[items.length - 1].lines.push(opaque[j] ? cont : fenceUnescape(cont));
      j++;
      continue;
    }
    if (!line.trim()) {
      let k = j + 1;
      while (k < r.end && !opaque[k] && !lines[k].trim()) k++;
      if (k < r.end && (opaque[k] || INDENTED.test(lines[k]) || ITEM.test(lines[k]))) {
        for (; j < k; j++) items[items.length - 1].lines.push("");
        continue;
      }
    }
    break;
  }
  q.choices = items.map((it) => ({ text: block(it.lines), explanation: null }));
  q.correct = items.flatMap((it, i) => (it.checked ? [i + 1] : []));

  // 해설: 문항 해설 → `n)` 선지 해설, `> 메타:`·`> 힌트:` 줄은 어디서든. 끝의 빈 줄·구분선(문항 사이)은 버린다
  let end = r.end;
  while (end > j && !opaque[end - 1] && (!lines[end - 1].trim() || RULE.test(lines[end - 1]))) end--;
  const general: string[] = [];
  const perChoice = new Map<number, string[]>();
  let target = general;
  for (let k = j; k < end; k++) {
    const line = lines[k];
    if (opaque[k]) {
      target.push(line);
      continue;
    }
    const mm = META.exec(line);
    if (mm) {
      applyMeta(q, mm[1], at(k), addHint);
      continue;
    }
    const hm = HINT.exec(line);
    if (hm) {
      // `> 힌트:` 블록: 이어지는 `>` 줄(메타·새 힌트 줄 제외)까지 여러 줄
      const start = k;
      const hl = [hm[1]];
      while (k + 1 < end && !opaque[k + 1] && QUOTE.test(lines[k + 1]) && !META.test(lines[k + 1]) && !HINT.test(lines[k + 1])) {
        k++;
        hl.push(unescapeLine(QUOTE.exec(lines[k])![1], [ESC_HINT_BODY]));
      }
      addHint(block(hl), at(start));
      continue;
    }
    const cm = CHOICE_EXPL.exec(line);
    if (cm && +cm[1] >= 1 && +cm[1] <= q.choices.length) {
      const n = +cm[1];
      if (!perChoice.has(n)) perChoice.set(n, []);
      target = perChoice.get(n)!;
      if (target.length) target.push("");
      target.push(fenceUnescape(cm[2] ?? ""));
      continue;
    }
    if (cm) q.warnings.push(`${at(k)}번째 줄: ${cm[1]}) 에 해당하는 선지가 없어 본문으로 둡니다.`);
    target.push(unescapeLine(fenceUnescape(line), EXPL_UNESC));
  }
  q.explanation = block(general) || null;
  for (const [n, ls] of perChoice) q.choices[n - 1].explanation = block(ls) || null;
  finishQuestion(q, at(first));
  return q;
}

function finishQuestion(q: ParsedQuestion, firstChoiceLine?: number) {
  const where = firstChoiceLine ? `${firstChoiceLine}번째 줄: ` : "";
  const n = q.choices.length;
  if (n && (n < MIN_CHOICES || n > MAX_CHOICES)) q.warnings.push(`${where}선지가 ${n}개입니다 (${MIN_CHOICES}~${MAX_CHOICES}개).`);
  if (!q.correct.length) q.warnings.push("정답이 없습니다. 미리보기에서 지정하세요.");
  if (!q.prompt) q.warnings.push("질문 본문이 비어 있습니다.");
}

/** 이 수 이상 이어진 체크박스 항목이면 (### 없이도) 문항 마크다운 문서로 본다 */
const DOC_ITEM_RUN = 4;
/** `###` 제목 영역(다음 제목 전) 안, 또는 `##` 단원 영역 안에서 정답 체크([x])가 하나 이상이면 이 수 이상 이어진 체크박스 항목이면 문서로 본다 (2지·3지) */
const DOC_ITEM_RUN_UNDER_Q = 2;

/**
 * 문항 마크다운 문서처럼 보이는가 (I6). `## 풀이 기록` 앞, 블록 밖에서 줄 머리 체크박스 항목이 이어진 수(이어 줄·빈 줄은 끊지 않음)로 본다:
 * 4개 이상이거나, `###` 제목 영역 안(다음 `#`~`###` 제목 전)에서 2개 이상, 또는 `##` 단원 영역 안에서 2개 이상이고 그중 `[x]` 가 있을 때
 * (`###` 없는 2·3지 문서 — `## 메모` 아래 빈 할 일 목록은 아니다). 제목은 항목 연속을 끊는다.
 * 시험지 텍스트에 섞인 `- [ ] 메모` 한 줄, `###` 제목과 떨어진 다른 절의 빈 체크박스로는 바뀌지 않는다. 판정이 서면 나머지 줄은 읽지 않는다.
 */
export function looksLikeQuestionDoc(text: string): boolean {
  const scan = blockScanner();
  let level = 0;
  let run = 0;
  let checked = 0;
  for (const line of eachLine(text)) {
    if (scan.next(line)) continue;
    if (RECORD.test(line)) break;
    const item = ITEM.exec(line);
    if (item) {
      run++;
      if (item[1] !== " ") checked++;
      if (run >= DOC_ITEM_RUN || (run >= DOC_ITEM_RUN_UNDER_Q && (level === 3 || (level === 2 && checked > 0)))) return true;
      continue;
    }
    if (!line.trim() || INDENTED.test(line)) continue;
    const h = HEADING.exec(line);
    if (h) level = h[1].length;
    run = 0;
    checked = 0;
  }
  return false;
}

function unclosedMessage(end: ScanEnd): string {
  const what = end.open === "$$" ? "$$ 수식 블록" : `코드 울타리(${end.open})`;
  return `${end.line + 1}번째 줄의 ${what}이 닫히지 않았습니다 — 문서 끝까지(뒤 문항·## ${QUESTION_DOC_RECORD_HEADING} 포함)가 그 블록 안 본문이 됩니다. 닫는 줄을 넣으세요.`;
}

/**
 * 문항 마크다운 문서를 읽는다. 줄을 앞에서부터 하나씩 읽으며 블록 상태와 문항 경계를 같이 따라가고,
 * 문항이 끝날 때마다(다음 제목 줄에서) 그 문항을 읽는다. `## 풀이 기록` 에서 멈춘다.
 * S6·S7. 상한을 넘는 문항은 시작이 보이는 즉시 error 를 돌려주고 나머지 줄은 읽지 않는다 (stoppedAtLine = 멈춘 줄, 1부터):
 *   `###` 문항은 그 제목 줄에서, 제목 없는 문항(문서 머리·`#`·`##` 뒤)은 첫 선지 체크박스 줄에서 — 그 문항의 본문은 읽지 않는다.
 */
export function parseQuestionDoc(text: string, opts: QuestionDocOptions = {}): QuestionDocResult {
  const max = opts.maxQuestions ?? QUESTION_DOC_MAX_QUESTIONS;
  const lines: string[] = [];
  const opaque: boolean[] = [];
  const scan = blockScanner();
  const warnings: string[] = [];
  let subject: string | null = null;
  let unitPath: string[] | null = null;
  const questions: ParsedQuestion[] = [];
  const take = (r: Region) => {
    const q = parseRegion(lines, opaque, r);
    if (q) questions.push(q);
    return questions.length <= max;
  };
  const tooMany = (line: number): QuestionDocResult => {
    const error = `문항이 ${max}개를 넘습니다. 나눠 보내세요.`;
    return { questions: [], warnings: [error], format: "none", subject, error, stoppedAtLine: line };
  };
  let record = false;
  let cur: Region = { explicit: false, head: 0, start: 0, end: 0, no: null, title: "", unitPath: null };
  /** cur 가 문항이 되는 것이 확정됐는가 (`###` 제목, 또는 제목 없는 영역의 첫 선지 줄) — 확정되는 순간 상한을 판정한다 */
  let counted = false;
  for (const line of eachLine(text)) {
    const i = lines.length;
    const inBlock = scan.next(line);
    if (!inBlock && RECORD.test(line)) {
      record = true;
      break;
    }
    lines.push(line);
    opaque.push(inBlock);
    if (inBlock) continue;
    const h = HEADING.exec(line);
    if (!h) {
      if (!counted && ITEM.test(line)) {
        counted = true;
        if (questions.length >= max) return tooMany(i + 1);
      }
      continue;
    }
    cur.end = i;
    if (!take(cur)) return tooMany(i + 1);
    counted = h[1].length === 3;
    if (counted && questions.length >= max) return tooMany(i + 1);
    const level = h[1].length;
    const t = (h[2] ?? "").trim();
    if (level === 1) {
      if (subject === null && t) subject = t;
      unitPath = null;
      cur = { explicit: false, head: i, start: i + 1, end: 0, no: null, title: "", unitPath };
    } else if (level === 2) {
      unitPath = parseUnitPath(t);
      cur = { explicit: false, head: i, start: i + 1, end: 0, no: null, title: "", unitPath };
    } else {
      const { no, title } = parseNumberHeading(t);
      cur = { explicit: true, head: i, start: i + 1, end: 0, no, title, unitPath };
    }
  }
  cur.end = lines.length;
  if (!take(cur)) return tooMany(lines.length);
  // I1. 닫히지 않은 블록은 뒤를 모두 삼킨다 — 문서 경고로 알린다 (블록이 열려 있으면 `## 풀이 기록` 도 블록 안이라 기록 절에서 멈추지 않는다)
  const end = scan.end();
  if (!record && end.open) warnings.push(unclosedMessage(end));
  if (!questions.length) warnings.push("문항 마크다운 문서에서 문항(줄 머리의 체크박스 선지 목록)을 찾지 못했습니다.");
  return { questions, warnings, format: questions.length ? "markdown" : "none", subject };
}

// ---- 출력기 ----

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();

/** 본문 조각의 문서 줄과 줄마다 블록 안인지 (조각만 따로 판정한 값 — 문서 전체 판정과 같아야 한다) */
type Body = { lines: string[]; opaque: boolean[] };

type BodyOpts = {
  /** 어디서든 막는 표시 */
  set: readonly Escape[];
  /** 위치 표시(EXPL_POS_ESC)를 파서가 떼는 조각인가 — 그렇다면 이미 `\` 가 붙은 줄은 하나 더 붙인다 */
  positional?: boolean;
  /** 첫 줄의 들여쓰기를 막는다 (문항 해설: 선지 이어 줄로 읽히지 않게) */
  first?: boolean;
  /** 첫 줄은 표시(`n) `) 뒤에 그대로 붙는다 — 막지 않는다 */
  rawFirst?: boolean;
};

/**
 * 본문 줄을 문서에 쓸 모양으로: 블록 밖 줄의 구조 표시는 `\` 로 막는다.
 * 닫히지 않은 블록은 닫는 줄을 덧붙이지 않고(원문이 바뀐다) 그 시작 줄을 표시 뒤 `\` 로 막는다 — 막은 뒤 다시 판정해
 * 뒤에 또 닫히지 않은 블록이 있으면 그것도 막는다. 이미 `\` 로 막힌 모양의 울타리 줄은 하나 더 붙인다 (파서가 하나를 뗀다).
 */
function bodyLines(text: string, o: BodyOpts): Body {
  const src = toLines(block(toLines(text)));
  const opened = new Set<number>();
  let lines = src;
  let scan = scanOpaque(lines);
  while (scan.end.open) {
    opened.add(scan.end.line);
    lines = src.map((l, i) => (opened.has(i) ? fenceEscape(l) : l));
    scan = scanOpaque(lines);
  }
  const { opaque } = scan;
  const last = lines.length - 1;
  const out: Body = { lines: [], opaque: [] };
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    let e: Escape | undefined;
    if (!opaque[i]) {
      if (!opened.has(i) && isFenceEscaped(l)) l = fenceEscape(l);
      if (!(o.rawFirst && i === 0)) {
        e = o.set.find((x) => x.test.test(l));
        if (!e && o.positional) {
          e = EXPL_POS_ESC.find((x) => x.strip.test(l));
          if (!e && o.first && i === 0 && ESC_INDENT.test.test(l)) e = ESC_INDENT;
          if (!e && i === last && ESC_RULE.test.test(l)) e = ESC_RULE;
        }
      }
    }
    out.lines.push(e ? e.add(l) : l);
    out.opaque.push(opaque[i]);
  }
  return out;
}

/** 표시 뒤에 붙이지 않고 다음 줄부터 써야 하는 첫 줄: 비었거나, 블록을 열거나, 들여쓰기로 시작 */
const ownLine = (first: string) => !first.trim() || opener(first) !== null || INDENTED.test(first);

const indent = (l: string) => (l ? `  ${l}` : "");

/** 단원 경로 요소: 줄바꿈·`>`·앞뒤 공백이 있거나 `"` 로 시작하면 따옴표 값으로, 아니면 그대로 */
const unitPathPart = (p: string) => (/[\r\n>]/.test(p) || p !== p.trim() || p.startsWith('"') ? quote(p) : p);

type Rendered = { lines: string[]; want: boolean[] };

function render(subjectName: string | null, questions: readonly QuestionDocItem[], safe: boolean): Rendered {
  const out: Rendered = { lines: [], want: [] };
  const line = (s: string) => {
    out.lines.push(s);
    out.want.push(false);
  };
  const body = (b: Body, from = 0, map: (l: string) => string = (l) => l) => {
    for (let i = from; i < b.lines.length; i++) {
      out.lines.push(map(b.lines[i]));
      out.want.push(b.opaque[i]);
    }
  };
  if (subjectName?.trim()) {
    line(`# ${oneLine(subjectName)}`);
    line("");
  }
  // 첫 문항도 단원 줄을 쓴다 — 단원 없는 문항은 `##` (단원 없음을 드러내고, 앞 단원에 붙어 읽히지 않게)
  let curPath: string | null = null;
  for (const q of questions) {
    const correct = answerList(q.correct);
    let path = (q.unitPath ?? []).filter((p) => p !== "").map(unitPathPart).join(" > ");
    // S2. 단원 "풀이 기록" 이 기록 절 시작으로 읽히지 않게 (맨 앞 `\` 는 파서가 하나 뗀다)
    if (path.startsWith("\\") || RECORD.test(`## ${path}`)) path = `\\${path}`;
    if (path !== curPath) {
      line(path ? `## ${path}` : "##");
      line("");
      curPath = path;
    }
    line(q.no !== null ? `### ${q.no}.` : "###");
    line("");
    if (q.prompt.trim()) {
      body(bodyLines(q.prompt, { set: PROMPT_ESC }));
      line("");
    }
    q.choices.forEach((c, i) => {
      const mark = correct.includes(i + 1) ? "x" : " ";
      const b = bodyLines(c.text, { set: [] });
      if (safe || ownLine(b.lines[0])) {
        line(`- [${mark}]`);
        body(b, 0, indent);
      } else {
        line(`- [${mark}] ${b.lines[0]}`);
        body(b, 1, indent);
      }
    });
    line("");
    if (q.explanation?.trim()) {
      body(bodyLines(q.explanation, { set: EXPL_ESC, positional: true, first: true }));
      line("");
    }
    q.choices.forEach((c, i) => {
      if (!c.explanation?.trim()) return;
      const first = toLines(block(toLines(c.explanation)))[0];
      if (safe || ownLine(first)) {
        line(`${i + 1})`);
        body(bodyLines(c.explanation, { set: EXPL_ESC, positional: true }));
      } else {
        const b = bodyLines(c.explanation, { set: EXPL_ESC, positional: true, rawFirst: true });
        line(`${i + 1}) ${b.lines[0]}`);
        body(b, 1);
      }
      line("");
    });
    const topic = q.topic ?? "";
    const tags = formatTags(q.tags);
    const meta = [
      q.difficulty ? `난이도 ${difficultyToDoc(q.difficulty)}` : null,
      q.points != null && q.points > 0 ? `배점 ${pointsText(q.points)}` : null,
      tags ? `태그 ${tags}` : null,
      topic ? `주제 ${needsQuote(topic) ? quote(topic) : topic}` : null,
      q.trapTypes?.length ? `함정 ${q.trapTypes.join(", ")}` : null,
      q.needsReview ? "검토필요" : null,
      q.format === "plain" ? "format plain" : null,
    ].filter(Boolean);
    if (meta.length) {
      line(`> 메타: ${meta.join(" · ")}`);
      line("");
    }
    if (q.hint?.trim()) {
      const hl = toLines(block(toLines(q.hint)));
      line(`> 힌트: ${hl[0]}`);
      for (let k = 1; k < hl.length; k++) {
        const l = hl[k];
        line(l ? `> ${ESC_HINT_BODY.test.test(l) ? ESC_HINT_BODY.add(l) : l}` : ">");
      }
      line("");
    }
  }
  return out;
}

/** B1. 문서 전체의 블록 판정이 조각마다 따로 한 판정과 같은가 (어긋나면 뒤 문항·풀이 기록이 블록에 삼켜진다) */
function layoutHolds(r: Rendered): boolean {
  const { opaque, end } = scanOpaque(r.lines);
  if (end.open) return false;
  for (let i = 0; i < opaque.length; i++) if (opaque[i] !== r.want[i]) return false;
  return true;
}

/**
 * 문항들을 문항 마크다운 문서로 (같은 단원이 이어지면 `##` 는 한 번).
 * 다 만든 뒤 블록 판정을 확인하고, 어긋나면 모든 선지·선지 해설의 표시를 제 줄에 두고 본문을 다음 줄부터 쓰는 모양으로 다시 만든다.
 * opts.safe 는 처음부터 그 모양으로 (검사용).
 */
export function toQuestionDoc(subjectName: string | null, questions: readonly QuestionDocItem[], opts: { safe?: boolean } = {}): string {
  let r = render(subjectName, questions, opts.safe === true);
  if (!opts.safe && !layoutHolds(r)) r = render(subjectName, questions, true);
  return r.lines.join("\n").trimEnd() + "\n";
}
