/**
 * 문항 마크다운 문서 (QuestionDoc, D-023) — 노션·옵시디언에서 쓴 그대로 반입하고, 내보내기도 같은 모양으로 만든다 (순수).
 *
 *   # <과목>                ← 선택. 반입 때는 무시 (과목은 화면·도구 인자)
 *   ## <단원 경로>           ← `3장 > 2절` 처럼 `>` 로 계층. `##` 만 쓰면 단원 없음
 *   ### 7.                  ← 문항 시작 (원래 번호, 선택). `### 7. 제목` 도 됨
 *   질문문 (자유 마크다운)
 *   - [ ] 선지 / - [x] 정답  ← 줄 머리의 연속한 체크박스 목록 = 선지. 이어 줄은 들여쓴다
 *   문항 해설 (선지 목록 다음부터 첫 `n)` 줄까지)
 *   n) 선지 n 해설
 *   > 메타: 난이도 3 · 태그 #a #b · 주제 … · 함정 scope_change · 검토필요 · format plain
 *   > 힌트: 첫 줄          ← 선택. 이어지는 `>` 줄까지 여러 줄
 *   ## 풀이 기록             ← 이 절부터 끝까지는 읽지 않는다 (내보내기의 학습 기록)
 *
 * 코드 울타리(``` · ~~~)와 `$$` 블록 안은 해석하지 않는다. 본문 줄이 구조 표시와 겹치면 출력기가 앞에 `\` 를 붙이고
 * 파서가 하나를 떼어 낸다 (왕복 불변식 R1: toQuestionDoc → parseQuestionDoc 은 같은 문항을 돌려준다).
 */
import { parseQuestionFormat } from "../question";
import type { QuestionFormat } from "../types";
import { TRAP_LABELS, TRAP_TYPES } from "@/shared/labels";
import { emptyQuestion, type OptionalField, type ParsedChoice, type ParsedQuestion, type ParseResult } from "./types";

/** 내보내기 끝의 학습 기록 절 이름. 파서는 `## 풀이 기록` 부터 끝까지 무시한다 (learning 내보내기와 공유) */
export const QUESTION_DOC_RECORD_HEADING = "풀이 기록";

type Difficulty = NonNullable<ParsedQuestion["difficulty"]>;

/** 출력기가 받는 문항 (ParsedQuestion 의 일부) */
export type QuestionDocItem = {
  no: number | null;
  unitPath: string[] | null;
  prompt: string;
  choices: ParsedChoice[];
  /** 정답 선지 번호 (1부터) */
  correct: number | null;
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
};

export type QuestionDocResult = ParseResult & {
  /** `# 과목` 줄 (반입에는 쓰지 않는다) */
  subject: string | null;
};

// ---- 줄 문법 ----

const ITEM = /^[-*+] \[( |x|X)\](?:[ \t]+(.*)|[ \t]*)$/;
const HEADING = /^(#{1,3})(?:[ \t]+(.*))?$/;
const CHOICE_EXPL = /^(\d{1,2})\)(?:[ \t]+(.*)|[ \t]*)$/;
const META = /^>[ \t]*메타[ \t]*[:：](.*)$/;
const HINT = /^>[ \t]*힌트[ \t]*[:：][ \t]?(.*)$/;
const QUOTE = /^>[ \t]?(.*)$/;
const RECORD = new RegExp(`^##[ \\t]+${QUESTION_DOC_RECORD_HEADING}[ \\t]*$`);
const RULE = /^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/;

/** 울타리·수식 판정 전에 떼는 줄 머리 (`2) ```sql`, `- [ ] $$…` 도 블록을 연다) */
const BLOCK_PREFIX = /^[ \t]*(?:\d{1,2}\\*\)[ \t]+|\\*[-*+] \[[ xX]\][ \t]+)?/;
const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;

const count = (s: string, sub: string) => s.split(sub).length - 1;

type ScanEnd = { fence: string | null; math: boolean };

/** 줄마다 "블록 안(해석하지 않음)" 인지. 블록을 여는 줄 자체는 false (그 줄의 `n)`·`- [ ]` 는 표시로 읽는다) */
function scanOpaque(lines: readonly string[]): { opaque: boolean[]; end: ScanEnd } {
  const opaque = new Array<boolean>(lines.length).fill(false);
  let fence: string | null = null;
  let math = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      opaque[i] = true;
      const m = FENCE_CLOSE.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      continue;
    }
    if (math) {
      opaque[i] = true;
      if (line.includes("$$")) math = false;
      continue;
    }
    const body = line.replace(BLOCK_PREFIX, "");
    const f = FENCE_OPEN.exec(body);
    if (f && !(f[1][0] === "`" && f[2].includes("`"))) {
      fence = f[1];
      continue;
    }
    if (body.startsWith("$$") && count(body, "$$") % 2 === 1) math = true;
  }
  return { opaque, end: { fence, math } };
}

// ---- 이스케이프 (본문 줄이 구조 표시와 겹칠 때) ----

type Escape = { test: RegExp; add: (l: string) => string; strip: RegExp; remove: (l: string) => string };
const leading = (re: string): Escape => ({
  test: new RegExp(`^\\\\*${re}`),
  add: (l) => `\\${l}`,
  strip: new RegExp(`^\\\\+${re}`),
  remove: (l) => l.slice(1),
});
const ESC_HEADING = leading("#{1,3}(?:[ \\t]|$)");
const ESC_ITEM = leading("[-*+] \\[[ xX]\\](?:[ \\t]|$)");
const ESC_META = leading(">[ \\t]*(?:메타|힌트)[ \\t]*[:：]");
/** 힌트 블록의 이어 줄(`> ` 뒤)이 메타·힌트 표시처럼 보일 때 */
const ESC_HINT_BODY = leading("(?:메타|힌트)[ \\t]*[:：]");
const ESC_CHOICE_EXPL: Escape = {
  test: /^\d{1,2}\\*\)(?:[ \t]|$)/,
  add: (l) => l.replace(/^(\d{1,2})/, "$1\\"),
  strip: /^\d{1,2}\\+\)(?:[ \t]|$)/,
  remove: (l) => l.replace(/^(\d{1,2})\\/, "$1"),
};
const PROMPT_ESC = [ESC_HEADING, ESC_ITEM];
const EXPL_ESC = [ESC_HEADING, ESC_ITEM, ESC_CHOICE_EXPL, ESC_META];

function unescapeLine(line: string, set: readonly Escape[]): string {
  for (const e of set) if (e.strip.test(line)) return e.remove(line);
  return line;
}

// ---- 공통 ----

const toLines = (s: string) => s.replace(/\r\n?/g, "\n").split("\n");

/** 앞뒤 빈 줄을 떼고 끝 공백을 지운다 (첫 줄의 들여쓰기는 남긴다) */
function block(lines: readonly string[]): string {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b).join("\n").trimEnd();
}

const DIFFICULTY_LEVELS: Difficulty[] = ["easy", "medium", "hard", "very_hard"];
const DIFFICULTY_WORDS: Record<string, Difficulty> = {
  easy: "easy", medium: "medium", hard: "hard", very_hard: "very_hard", "very hard": "very_hard", veryhard: "very_hard",
  하: "easy", 쉬움: "easy", 중: "medium", 보통: "medium", 상: "hard", 어려움: "hard", 최상: "very_hard", 매우어려움: "very_hard", "매우 어려움": "very_hard",
};

/** 난이도 값: 1~4 · easy/medium/hard/very_hard · 하/중/상/최상 */
export function difficultyFromDoc(raw: string): Difficulty | null {
  const v = raw.trim().toLowerCase();
  if (/^[1-4]$/.test(v)) return DIFFICULTY_LEVELS[+v - 1];
  return DIFFICULTY_WORDS[v] ?? null;
}

/** 난이도를 문서에 쓰는 값 (1~4) */
export const difficultyToDoc = (d: Difficulty) => DIFFICULTY_LEVELS.indexOf(d) + 1;

// ---- 파서 ----

type Region = { explicit: boolean; head: number; start: number; end: number; no: number | null; title: string; unitPath: string[] | null };

function parseUnitPath(text: string): string[] | null {
  const parts = text
    .split(/(?<!\\)>/)
    .map((p) => p.replace(/\\>/g, ">").trim())
    .filter(Boolean);
  return parts.length ? parts : null;
}

function parseNumberHeading(text: string): { no: number | null; title: string } {
  const m = /^(\d{1,4})[ \t]*(?:[.)]|번)?(?:[ \t]+(.*))?$/.exec(text);
  if (!m) return { no: null, title: text };
  return { no: +m[1], title: (m[2] ?? "").trim() };
}

const TRAP_BY_LABEL = new Map(Object.entries(TRAP_LABELS).map(([code, label]) => [label, code]));

/** 따옴표 밖의 구분자로 나눈다 */
function splitOutsideQuotes(s: string, sep: RegExp): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && sep.test(ch)) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

const META_KEYS = new Set(["난이도", "difficulty", "태그", "tags", "tag", "format", "형식", "주제", "topic", "함정", "traps", "trap_types", "힌트", "hint"]);
const REVIEW = /^(?:검토[ \t]*필요|needs_review)(?:[ \t]+(.*))?$/i;
const startsWithKey = (frag: string) => REVIEW.test(frag) || META_KEYS.has((/^(\S+)/.exec(frag)?.[1] ?? "").toLowerCase());

/** 태그 값: `#a #"b, c"` (# 가 있으면 # 기준) 또는 `a, b` */
export function parseTags(value: string): string[] {
  if (value.includes("#")) return [...value.matchAll(/#"([^"]*)"|#([^\s#,]+)/g)].map((m) => (m[1] ?? m[2]).trim()).filter(Boolean);
  return value.split(",").map((t) => t.trim()).filter(Boolean);
}

/** 태그를 문서에 쓰는 모양: `#태그`, 공백·쉼표·#·· 가 있으면 `#"태그"` */
export const formatTags = (tags: readonly string[]) => tags.map((t) => (/[\s,#·"]/.test(t) ? `#"${t.replace(/"/g, "'")}"` : `#${t}`)).join(" ");

const given = (q: ParsedQuestion, f: OptionalField) => {
  q.given ??= [];
  if (!q.given.includes(f)) q.given.push(f);
};

/**
 * `> 메타:` 뒤. 항목은 `·` 로 나뉘고 `키 값` 쌍 (`,` 뒤가 아는 키면 거기서도 나뉜다). 순서 무관.
 * 키: 난이도 · 태그 · 주제 · 함정 · 힌트(한 줄) · 검토필요 · format
 */
function applyMeta(q: ParsedQuestion, content: string, lineNo: number) {
  const items: string[] = [];
  for (const part of splitOutsideQuotes(content, /·/)) {
    for (const frag of splitOutsideQuotes(part, /,/)) {
      const t = frag.trim();
      if (items.length && !startsWithKey(t)) items[items.length - 1] += `,${frag}`;
      else if (t) items.push(t);
    }
  }
  for (const raw of items.map((i) => i.trim()).filter(Boolean)) {
    const rv = REVIEW.exec(raw);
    if (rv) {
      const v = rv[1]?.trim().toLowerCase();
      q.needsReview = !v || !["false", "no", "아니오", "아니요", "없음", "0"].includes(v);
      continue;
    }
    const m = /^(\S+)(?:[ \t]+([\s\S]*))?$/.exec(raw)!;
    const key = m[1].toLowerCase();
    const value = (m[2] ?? "").trim();
    if (key === "난이도" || key === "difficulty") {
      const d = difficultyFromDoc(value);
      if (d) q.difficulty = d;
      else q.warnings.push(`${lineNo}번째 줄: 난이도 "${value}" 를 알 수 없어 비웠습니다 (1~4, easy/medium/hard/very_hard, 하/중/상/최상).`);
      given(q, "difficulty");
    } else if (key === "태그" || key === "tags" || key === "tag") {
      q.tags.push(...parseTags(value));
      given(q, "tags");
    } else if (key === "주제" || key === "topic") {
      q.topic = value.replace(/^"([\s\S]*)"$/, "$1").trim() || null;
      given(q, "topic");
    } else if (key === "힌트" || key === "hint") {
      q.hint = value || null;
      given(q, "hint");
    } else if (key === "함정" || key === "traps" || key === "trap_types") {
      for (const t of value.split(",").map((x) => x.trim()).filter(Boolean)) {
        const code = TRAP_TYPES.includes(t) ? t : TRAP_BY_LABEL.get(t);
        if (code) q.trapTypes.push(code);
        else {
          q.trapTypes.push(t);
          q.warnings.push(`${lineNo}번째 줄: 함정 유형 "${t}" 는 알려진 코드가 아닙니다 (그대로 저장).`);
        }
      }
      given(q, "trapTypes");
    } else if (key === "format" || key === "형식") {
      const f = parseQuestionFormat(value);
      if (f.ok) q.format = f.value;
      else q.warnings.push(`${lineNo}번째 줄: format 은 "markdown" 또는 "plain" 이어야 합니다 ("${value}" 는 무시, 기본 markdown).`);
    } else {
      q.warnings.push(`${lineNo}번째 줄: 메타 항목 "${raw}" 를 알 수 없어 무시했습니다 (난이도·태그·주제·함정·힌트·검토필요·format).`);
    }
  }
}

function parseRegion(lines: readonly string[], opaque: readonly boolean[], r: Region): ParsedQuestion | null {
  const at = (i: number) => i + 1; // 줄 번호 (1부터)
  let first = -1;
  for (let i = r.start; i < r.end; i++) if (!opaque[i] && ITEM.test(lines[i])) {
    first = i;
    break;
  }
  if (first < 0 && !r.explicit) return null;

  const q = emptyQuestion(r.no);
  q.unitPath = r.unitPath;
  q.needsReview = false;
  q.format = "markdown";
  q.given = [];
  const promptEnd = first < 0 ? r.end : first;
  q.prompt = block(lines.slice(r.start, promptEnd).map((l, k) => (opaque[r.start + k] ? l : unescapeLine(l, PROMPT_ESC))));
  if (!q.prompt && r.title) q.prompt = r.title;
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
      items.push({ lines: [m[2] ?? ""], checked: m[1] !== " ", line: j });
      j++;
      continue;
    }
    if (opaque[j] || (/^[ \t]/.test(line) && line.trim())) {
      items[items.length - 1].lines.push(line.startsWith("\t") ? line.slice(1) : line.replace(/^ {1,2}/, ""));
      j++;
      continue;
    }
    if (!line.trim()) {
      let k = j + 1;
      while (k < r.end && !opaque[k] && !lines[k].trim()) k++;
      if (k < r.end && (opaque[k] || /^[ \t]/.test(lines[k]) || ITEM.test(lines[k]))) {
        for (; j < k; j++) items[items.length - 1].lines.push("");
        continue;
      }
    }
    break;
  }
  q.choices = items.map((it) => ({ text: block(it.lines), explanation: null }));
  const checked = items.filter((it) => it.checked);
  if (checked.length === 1) q.correct = items.indexOf(checked[0]) + 1;
  else if (checked.length > 1) q.warnings.push(`${at(checked[1].line)}번째 줄: 정답 표시 [x] 가 ${checked.length}개입니다. 하나만 체크하세요.`);

  // 해설: 문항 해설 → `n)` 선지 해설, `> 메타:` 줄은 어디서든
  let end = r.end;
  while (end > j && !opaque[end - 1] && (!lines[end - 1].trim() || RULE.test(lines[end - 1]))) end--;
  const general: string[] = [];
  const perChoice = new Map<number, string[]>();
  let target = general;
  for (let k = j; k < end; k++) {
    const line = lines[k];
    if (!opaque[k]) {
      const mm = META.exec(line);
      if (mm) {
        applyMeta(q, mm[1], at(k));
        continue;
      }
      const hm = HINT.exec(line);
      if (hm) {
        // `> 힌트:` 블록: 이어지는 `>` 줄(메타·새 힌트 줄 제외)까지 여러 줄
        const hl = [hm[1]];
        while (k + 1 < end && !opaque[k + 1] && QUOTE.test(lines[k + 1]) && !META.test(lines[k + 1]) && !HINT.test(lines[k + 1])) {
          k++;
          hl.push(unescapeLine(QUOTE.exec(lines[k])![1], [ESC_HINT_BODY]));
        }
        q.hint = block(hl) || null;
        given(q, "hint");
        continue;
      }
      const cm = CHOICE_EXPL.exec(line);
      if (cm && +cm[1] >= 1 && +cm[1] <= q.choices.length) {
        const n = +cm[1];
        if (!perChoice.has(n)) perChoice.set(n, []);
        target = perChoice.get(n)!;
        if (target.length) target.push("");
        target.push(cm[2] ?? "");
        continue;
      }
      if (cm) q.warnings.push(`${at(k)}번째 줄: ${cm[1]}) 에 해당하는 선지가 없어 본문으로 둡니다.`);
      target.push(unescapeLine(line, EXPL_ESC));
      continue;
    }
    target.push(line);
  }
  q.explanation = block(general) || null;
  for (const [n, ls] of perChoice) q.choices[n - 1].explanation = block(ls) || null;
  finishQuestion(q, at(first));
  return q;
}

function finishQuestion(q: ParsedQuestion, firstChoiceLine?: number) {
  const where = firstChoiceLine ? `${firstChoiceLine}번째 줄: ` : "";
  if (q.choices.length && q.choices.length < 4) q.warnings.push(`${where}선지가 ${q.choices.length}개뿐입니다 (4~5개).`);
  while (q.choices.length < 4) q.choices.push({ text: "(선지 없음)", explanation: null });
  if (q.choices.length > 5) {
    q.warnings.push(`${where}선지가 ${q.choices.length}개입니다. 5개까지만 저장됩니다.`);
    q.choices = q.choices.slice(0, 5);
    if (q.correct !== null && q.correct > 5) q.correct = null;
  }
  if (q.correct === null) q.warnings.push("정답이 없습니다. 미리보기에서 지정하세요.");
  if (!q.prompt) q.warnings.push("질문 본문이 비어 있습니다.");
}

function recordCut(lines: readonly string[], opaque: readonly boolean[]): number {
  for (let i = 0; i < lines.length; i++) if (!opaque[i] && RECORD.test(lines[i])) return i;
  return lines.length;
}

/** 문항 마크다운 문서처럼 보이는가: (`## 풀이 기록` 앞, 블록 밖) 줄 머리에 체크박스 항목이 있다 */
export function looksLikeQuestionDoc(text: string): boolean {
  const lines = toLines(text);
  const { opaque } = scanOpaque(lines);
  const cut = recordCut(lines, opaque);
  for (let i = 0; i < cut; i++) if (!opaque[i] && ITEM.test(lines[i])) return true;
  return false;
}

export function parseQuestionDoc(text: string): QuestionDocResult {
  const lines = toLines(text);
  const { opaque } = scanOpaque(lines);
  const cut = recordCut(lines, opaque);
  let subject: string | null = null;
  let unitPath: string[] | null = null;
  const regions: Region[] = [];
  let cur: Region = { explicit: false, head: 0, start: 0, end: cut, no: null, title: "", unitPath: null };
  for (let i = 0; i < cut; i++) {
    if (opaque[i]) continue;
    const h = HEADING.exec(lines[i]);
    if (!h) continue;
    cur.end = i;
    regions.push(cur);
    const level = h[1].length;
    const t = (h[2] ?? "").trim();
    if (level === 1) {
      if (subject === null && t) subject = t;
      unitPath = null;
      cur = { explicit: false, head: i, start: i + 1, end: cut, no: null, title: "", unitPath };
    } else if (level === 2) {
      unitPath = parseUnitPath(t);
      cur = { explicit: false, head: i, start: i + 1, end: cut, no: null, title: "", unitPath };
    } else {
      const { no, title } = parseNumberHeading(t);
      cur = { explicit: true, head: i, start: i + 1, end: cut, no, title, unitPath };
    }
  }
  cur.end = cut;
  regions.push(cur);
  const questions = regions.map((r) => parseRegion(lines, opaque, r)).filter((q): q is ParsedQuestion => q !== null);
  const warnings = questions.length ? [] : ["문항 마크다운 문서에서 문항(줄 머리의 체크박스 선지 목록)을 찾지 못했습니다."];
  return { questions, warnings, format: questions.length ? "markdown" : "none", subject };
}

// ---- 출력기 ----

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();

/** 본문 줄을 문서에 쓸 모양으로: 블록 밖 줄의 구조 표시는 `\` 로 막고, 닫히지 않은 블록은 닫는다 */
function bodyLines(text: string, set: readonly Escape[], skipFirst = false): string[] {
  const lines = toLines(block(toLines(text)));
  const { opaque, end } = scanOpaque(lines);
  const out = lines.map((l, i) => (opaque[i] || (skipFirst && i === 0) ? l : (set.find((e) => e.test.test(l))?.add(l) ?? l)));
  if (end.fence) out.push(end.fence);
  else if (end.math) out.push("$$");
  return out;
}

/** 줄이 블록(울타리·$$)을 여는가 — 선지·선지 해설 첫 줄이면 표시 줄 다음 줄로 내린다 */
const opensBlock = (line: string) => {
  const t = line.trimStart();
  return FENCE_OPEN.test(t) || t.startsWith("$$");
};

const indent = (l: string) => (l ? `  ${l}` : "");

/** 문항들을 문항 마크다운 문서로 (같은 단원이 이어지면 `##` 는 한 번) */
export function toQuestionDoc(subjectName: string | null, questions: readonly QuestionDocItem[]): string {
  const L: string[] = [];
  if (subjectName?.trim()) L.push(`# ${oneLine(subjectName)}`, "");
  let curPath = "";
  for (const q of questions) {
    const path = (q.unitPath ?? []).map((p) => oneLine(p).replace(/>/g, "\\>")).filter(Boolean).join(" > ");
    if (path !== curPath) {
      L.push(path ? `## ${path}` : "##", "");
      curPath = path;
    }
    L.push(q.no !== null && q.no !== undefined ? `### ${q.no}.` : "###", "");
    if (q.prompt.trim()) L.push(...bodyLines(q.prompt, PROMPT_ESC), "");
    q.choices.forEach((c, i) => {
      const mark = q.correct === i + 1 ? "x" : " ";
      const ls = bodyLines(c.text, []);
      if (!ls[0] || opensBlock(ls[0])) L.push(`- [${mark}]`, ...ls.map(indent));
      else L.push(`- [${mark}] ${ls[0]}`, ...ls.slice(1).map(indent));
    });
    L.push("");
    if (q.explanation?.trim()) L.push(...bodyLines(q.explanation, EXPL_ESC), "");
    q.choices.forEach((c, i) => {
      if (!c.explanation?.trim()) return;
      const first = block(toLines(c.explanation)).split("\n")[0];
      if (!first.trim() || opensBlock(first)) L.push(`${i + 1})`, ...bodyLines(c.explanation, EXPL_ESC), "");
      else {
        const ls = bodyLines(c.explanation, EXPL_ESC, true);
        L.push(`${i + 1}) ${ls[0]}`, ...ls.slice(1), "");
      }
    });
    const meta = [
      q.difficulty ? `난이도 ${difficultyToDoc(q.difficulty)}` : null,
      q.tags.length ? `태그 ${formatTags(q.tags)}` : null,
      q.topic?.trim() ? `주제 ${/[·,"]/.test(oneLine(q.topic)) ? `"${oneLine(q.topic).replace(/"/g, "'")}"` : oneLine(q.topic)}` : null,
      q.trapTypes?.length ? `함정 ${q.trapTypes.join(", ")}` : null,
      q.needsReview ? "검토필요" : null,
      q.format === "plain" ? "format plain" : null,
    ].filter(Boolean);
    if (meta.length) L.push(`> 메타: ${meta.join(" · ")}`, "");
    if (q.hint?.trim()) {
      const hl = toLines(block(toLines(q.hint)));
      L.push(`> 힌트: ${hl[0]}`, ...hl.slice(1).map((l) => (l ? `> ${ESC_HINT_BODY.test.test(l) ? ESC_HINT_BODY.add(l) : l}` : ">")), "");
    }
  }
  return L.join("\n").trimEnd() + "\n";
}
