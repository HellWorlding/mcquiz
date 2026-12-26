import { emptyQuestion, type ParsedQuestion, type ParseResult } from "./types";
import { UNIT_NO_MARKED, soleUnitNo } from "./unit-no";

/**
 * 문제지 텍스트 파서.
 *  - 형식 2: `N. 질문` + `1) 선지`… + (별도 또는 같은 파일의) `N. 정답: k번` / `  k) 해설`
 *  - 형식 3: 복기 메모. 선지 번호가 `1 `, `1)`, `①`, `(1)` 어느 것이어도 됨. 정답·해설 없을 수 있음.
 *  - 줄바꿈이 깨져 한 줄에 여러 선지·문항이 붙은 경우도 번호 순서로 다시 나눈다.
 *  - 정답 목록(format-multi-answer §C): `정답: 1, 3` · `정답 1 3` · `정답 ①③` · `12. 1,3` · `12 - 1,3`(정답지) · `정답: B, D` · `Answer: BD`(A~J = 1~10).
 *    구분자 없는 여러 자리 숫자(`정답: 13`)는 추측하지 않고 오류로 알린다.
 */

const CIRCLED: Record<string, number> = {
  "①": 1, "②": 2, "③": 3, "④": 4, "⑤": 5, "⑥": 6, "⑦": 7, "⑧": 8, "⑨": 9, "⑩": 10,
  "⑴": 1, "⑵": 2, "⑶": 3, "⑷": 4, "⑸": 5,
  "❶": 1, "❷": 2, "❸": 3, "❹": 4, "❺": 5,
};

export function normalizeText(raw: string): string {
  let s = raw.replace(/\r\n?/g, "\n").replace(/ /g, " ").replace(/\t/g, " ");
  // 전각 숫자 → 반각
  s = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xff10 + 0x30));
  // 원문자 → (n)  (앞뒤에 공백을 넣어 마커로 인식되게)
  s = s.replace(/[①-⑩⑴-⑸❶-❺]/g, (c) => ` (${CIRCLED[c]}) `);
  s = s.replace(/．/g, ".");
  return s;
}

type MarkerKind = "dot" | "paren" | "wrapped" | "plain";
type Segment = { marker: { kind: MarkerKind; n: number } | null; text: string; lineStart: boolean };

const LINE_START_MARKER =
  /^\s*(?:\((\d{1,2})\)|(\d{1,3})\s*[.)]|(\d)(?=\s)|(?:문제|Q|q)\s*(\d{1,3})\s*[.):]?|(\d{1,3})\s*번[.)]?)\s*/;
const INLINE_MARKER = /(?<=\s)(?:\((\d{1,2})\)|(\d{1,3})[.)])(?=\s)/g;

function parseLeading(line: string): { marker: Segment["marker"]; rest: string } {
  const m = LINE_START_MARKER.exec(line);
  if (!m) return { marker: null, rest: line.trim() };
  const rest = line.slice(m[0].length);
  if (m[1] !== undefined) return { marker: { kind: "wrapped", n: +m[1] }, rest };
  if (m[2] !== undefined) {
    const kind: MarkerKind = m[0].trimEnd().endsWith(")") ? "paren" : "dot";
    return { marker: { kind, n: +m[2] }, rest };
  }
  if (m[3] !== undefined) return { marker: { kind: "plain", n: +m[3] }, rest };
  if (m[4] !== undefined) return { marker: { kind: "dot", n: +m[4] }, rest };
  if (m[5] !== undefined) return { marker: { kind: "dot", n: +m[5] }, rest };
  return { marker: null, rest: line.trim() };
}

/** 한 줄을 (선두 마커 + 본문) 조각과, 본문 안에 들어 있는 후보 마커 조각들로 나눈다 */
function segmentLine(line: string, keyOnly = false): Segment[] {
  const { marker, rest } = parseLeading(line);
  const segs: Segment[] = [];
  // 정답 목록(`정답 (1)  (3)` · 정답지의 `12. (1)  (3)`)은 선지 표시로 쪼개지 않는다
  const answer = answerOf(rest, keyOnly && marker?.kind === "dot");
  let last = 0;
  let first = true;
  const pushSeg = (mk: Segment["marker"], text: string) => {
    segs.push({ marker: mk, text: text.trim(), lineStart: first });
    first = false;
  };
  let cur: Segment["marker"] = marker;
  // 이어 번호를 해설로 넘긴 정답 줄(cut)은 꼬리도 쪼개지 않는다 — 넘긴 `(4)` 가 선지 표시로 잘리면 경고 근거가 사라진다
  INLINE_MARKER.lastIndex = answer ? (answer.cut ? rest.length : rest.length - answer.tail.length) : 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_MARKER.exec(rest))) {
    pushSeg(cur, rest.slice(last, m.index));
    cur = m[1] !== undefined ? { kind: "wrapped", n: +m[1] } : { kind: m[0].endsWith(")") ? "paren" : "dot", n: +m[2] };
    last = m.index + m[0].length;
  }
  pushSeg(cur, rest.slice(last));
  return segs;
}

const SEPARATOR = /^[\s=\-–—_*#~·.]{3,}$/;
const UNIT_HEADER = /^\s*[\[(【]?\s*(?:제\s*)?(\d{1,3})\s*(?:강|차시|단원|과)\s*[\])】]?\s*(.*)$/;
const INLINE_UNIT = /[\[(【]\s*(?:제\s*)?(\d{1,3})\s*(?:강|차시|단원)\s*[\])】]/;
const ANSWER_WORD = /^\s*(?:정답|답|answer)\s*[:：]?\s*/i;
const COMPACT_LEAD = /^\s*[-:：→]?\s*/;
/** 문제지 모드의 번호 줄 정답은 예전처럼 한 자리 하나만 (`1. 10`·`1. 1, 3` 같은 선지 본문을 정답으로 읽지 않게) */
const SINGLE_COMPACT = /^\s*[-:：→]?\s*[(\[]?\d[)\]]?\s*번?\s*$/;
/** 정답지(별도 파일)의 `12 - 1,3` — 같은 파일(복기 메모)에서는 읽지 않는다 (문제지의 `3 - 4` 같은 본문과 헷갈리지 않게) */
const DASH_ANSWER = /^\s*(\d{1,3})\s*[-–→]\s*(.+)$/;
/** 번호 하나: (n) · [n] · 숫자(뒤에 글자가 붙으면 번호가 아니다 — `12월`) + 선택 `번` */
const NUM_SRC = "\\((\\d{1,2})\\)|\\[(\\d{1,2})\\]|(\\d+)(?=번|[^\\p{L}\\p{N}]|$)";
const NUM_TOKEN = new RegExp(`^(?:${NUM_SRC})\\s*번?`, "u");
/** 영문 A~J 묶음 하나 (붙여 쓴 BD 도) */
const LETTER_TOKEN = /^([A-J]+)(?=번|[^\p{L}\p{N}]|$)\s*번?/u;
/** 목록 구분자는 쉼표만 (팀장 결정 2026-12-25: `/`·`·`·공백으로 이은 아라비아 숫자는 목록으로 읽지 않는다 — base 와 같게 첫 번호 + 해설) */
const LIST_SEP = /^\s*[,，、]\s*/;
/** 목록을 접속어로 이은 표기(`①과 ③` · `1 및 3` · `1;3`)는 추측하지 않는다 */
const CONNECTOR = new RegExp(`^\\s*(?:과|와|및|&|;)\\s*(?:${NUM_SRC}|[A-J](?![\\p{L}\\p{N}]))`, "u");
/** 정답 단어 뒤가 번호처럼 시작하면(숫자 · `(` · `[` · 영문 한 글자) 읽지 못해도 정답 줄로 보고 경고한다 */
const ANSWERISH = /^\s*(?:\d|\(|\[|[A-J](?![\p{L}\p{N}]))/u;
/** 정답 표기 경고의 머리 (정답지 병합이 이 경고를 문항 경고로 옮긴다) */
const ANSWER_WARN = "정답 표기";

/**
 * 이어 읽을 번호가 해설 속 참조처럼 보이는가 — 목록에 넣지 않고 그 앞에서 끊는다 (리뷰 PR #160 M1·r2, 팀장 결정).
 * "ref": 한글이 바로 붙은 참조(`2번은` · `(2)은` · `2)은` · `2.번`) — 경고 없이 해설.
 * "unsure": 복수 정답을 뜻했을 수도 있는 모양(`④번 해설` 처럼 `번` 뒤에 글, 괄호 번호 뒤 공백 하나 + 한글 `(3) 해설` · `②은`,
 *   `2) 해설`). 문장 끝 마침표(`1, 3. 해설`)는 목록 그대로 — 정답은 같게 두되 경고 + 검토 필요. 줄 끝의 `③번` 은 목록이다.
 * 원문자는 normalizeText 가 뒤에 공백 하나를 넣으므로 괄호 번호 뒤 공백 하나 + 한글은 "unsure" 로 본다.
 */
function glued(m: RegExpExecArray, after: string, comma = false): "ref" | "unsure" | false {
  const core = m[0].replace(/\s+$/, "");
  const ws = m[0].length - core.length;
  // 쉼표 목록 끝의 `번이`·`번입니다`(`1, 3번입니다` · `②, ④번이 맞다`)는 정답을 말하는 문장일 수 있다 — 경고 + 검토 필요 (리뷰 PR #160 r3 I1)
  if (comma && ws === 0 && /번$/.test(core) && /^[이입]/u.test(after)) return "unsure";
  if (ws === 0 && /^[).]?\p{Script=Hangul}/u.test(after)) return "ref";
  if (ws === 0 && /^\)\s+\S/u.test(after)) return "unsure";
  if (/번$/.test(core) && after.trim()) return "unsure";
  if (ws === 1 && /^[(\[].*[)\]]$/.test(core) && /^\p{Script=Hangul}/u.test(after)) return "unsure";
  return false;
}

/** ords: 읽은 번호 · bad: 구분자 없는 여러 자리 숫자 · unclear: 목록으로 읽지 못한 표기(경고 + 정답 없음) · tail: 목록 뒤 글 */
type AnswerValue = { ords: number[]; bad: string[]; unclear?: string; tail: string; /** 해설로 넘긴 이어 번호가 복수 정답이었을 수도 있음 (경고 + 검토 필요) */ cut?: boolean };

/**
 * 정답 번호 목록을 앞에서 읽는다 (format-multi-answer §C). 번호는 쉼표(`,`·`、`)로 잇고, 첫 비번호 글에서 멈춰 그 뒤는 tail(해설).
 * 공백으로 이은 번호는 원문자(normalizeText 뒤 `(n)`)·`[n]`·영문만 목록으로 읽는다 — `정답: 3 2번은 오답` 은 3 + 해설(base 와 같다). 10 을 넘는 여러 자리 숫자는 bad (구분자 없는 `13` 을 추측하지 않는다).
 * 영문은 쉼표로 이었거나 뒤에 글이 없을 때만, 붙여 쓴 묶음은 알파벳 순(BD)일 때만 읽는다. 접속어로 이은 목록은 unclear. whole 이면 뒤에 글이 없어야 한다.
 */
function readAnswerValue(s: string, whole = false): AnswerValue | null {
  const num = NUM_TOKEN.exec(s);
  const re = num ? NUM_TOKEN : LETTER_TOKEN;
  let m: RegExpExecArray | null = num ?? LETTER_TOKEN.exec(s);
  if (!m) return null;
  const letters = re === LETTER_TOKEN;
  const out: AnswerValue = { ords: [], bad: [], tail: s };
  let commas = false;
  for (;;) {
    if (letters) {
      const ords = [...m[1]].map((ch) => ch.charCodeAt(0) - 64);
      if (ords.some((o, i) => i > 0 && o <= ords[i - 1])) out.unclear = m[1];
      out.ords.push(...ords);
    } else {
      const digits = m[1] ?? m[2] ?? m[3];
      if (digits.length > 1 && +digits > 10) out.bad.push(digits);
      else out.ords.push(+digits);
    }
    out.tail = out.tail.slice(m[0].length);
    const sep = LIST_SEP.exec(out.tail);
    const rest = sep ? out.tail.slice(sep[0].length) : "";
    const next = sep ? re.exec(rest) : null;
    const cut = next ? glued(next, rest.slice(next[0].length), true) : false;
    if (cut === "unsure") out.cut = true;
    if (sep && next && !cut) {
      commas = true;
      out.tail = out.tail.slice(sep[0].length);
      m = next;
      continue;
    }
    // 공백으로 이은 번호(TOKEN 이 뒤 공백을 이미 먹었다)는 원문자·[n]·영문끼리만. 아라비아 숫자는 공백으로 잇지 않는다
    // `①번 ③번` 처럼 `번` 뒤의 공백은 TOKEN 이 먹지 않으므로 여기서 건너뛴다 (Codex P2)
    const lead = /^\s*/.exec(out.tail)![0];
    const spaced: RegExpExecArray | null = letters || m[3] === undefined ? re.exec(out.tail.slice(lead.length)) : null;
    if (!spaced || (!letters && spaced[3] !== undefined)) break;
    const spacedCut = glued(spaced, out.tail.slice(lead.length + spaced[0].length));
    if (spacedCut === "unsure") out.cut = true;
    if (spacedCut) break;
    out.tail = out.tail.slice(lead.length);
    m = spaced;
  }
  out.tail = out.tail.replace(LIST_SEP, "");
  if (CONNECTOR.test(out.tail)) out.unclear = s.trim();
  if (letters && out.tail.trim() && !commas) out.unclear = s.trim();
  if (whole && out.tail.trim()) return null;
  return out;
}

/** `정답: …` 줄(번호처럼 시작하는데 읽지 못하면 unclear), 또는 compact 이면 번호만 나열한 `…` */
function answerOf(text: string, compact: boolean): AnswerValue | null {
  const w = ANSWER_WORD.exec(text);
  if (w) {
    const v = text.slice(w[0].length);
    return readAnswerValue(v) ?? (ANSWERISH.test(v) ? { ords: [], bad: [], unclear: v.trim(), tail: "" } : null);
  }
  return compact ? readAnswerValue(text.replace(COMPACT_LEAD, ""), true) : null;
}

/** 정답지 한 줄에 붙은 여러 문항(`1. ①③ 2. ②④`)을 `N.` 앞에서 나눈다 (번호 줄로 시작할 때만) */
const splitKeyLine = (line: string): string[] => (/^\s*\d{1,3}\s*\./.test(line) ? line.split(/\s+(?=\d{1,3}\.\s)/) : [line]);
const EXPLAIN = /^\s*(?:해설|풀이|설명)\s*[:：]\s*(.*)$/;
const HINT = /^\s*(?:힌트|hint)\s*[:：]\s*(.*)$/i;
const TAG = /#([\p{L}\p{N}_]+)/gu;
const QUESTION_ENDING = /(\?|것은|것을|고르시오|고르면|옳은|옳지 않은|틀린|맞는|아닌|무엇인가|알맞은|적절한|해당하는|설명으로|경우는|내용은|것이다|순서대로|어느 것|가장)\s*[.?]?\s*$/;

function looksLikeQuestion(text: string): boolean {
  return QUESTION_ENDING.test(text.trim()) || text.trim().endsWith("?");
}

type State = {
  questions: ParsedQuestion[];
  cur: ParsedQuestion | null;
  mode: "questions" | "answers";
  /** answers 모드에서 해설이 붙는 문항 */
  target: ParsedQuestion | null;
  lastExplainOrd: number | null;
  unitHint: number | null;
  warnings: string[];
  plainStyle: boolean;
  pendingExplanation: string | null;
  /** 정답지만 읽는 중 (정답 표기 오류만 있는 빈 문항도 남겨 경고를 넘긴다) */
  keyOnly: boolean;
};

function finish(st: State) {
  const q = st.cur;
  if (!q) return;
  q.prompt = q.prompt.trim();
  for (const c of q.choices) c.text = c.text.trim();
  if (st.pendingExplanation) {
    q.explanation = q.explanation ? `${q.explanation}\n${st.pendingExplanation}` : st.pendingExplanation;
    st.pendingExplanation = null;
  }
  if (q.prompt || q.choices.length || q.correct.length || (st.keyOnly && q.warnings.length)) st.questions.push(q);
  st.cur = null;
  st.plainStyle = false;
}

function startQuestion(st: State, no: number | null, text: string) {
  finish(st);
  const q = emptyQuestion(no);
  const um = INLINE_UNIT.exec(text);
  if (um) {
    q.unitHint = +um[1];
    text = text.replace(INLINE_UNIT, " ");
  } else if (st.unitHint !== null) {
    q.unitHint = st.unitHint;
  }
  q.prompt = text.trim();
  st.cur = q;
  st.mode = "questions";
  st.target = null;
  st.lastExplainOrd = null;
}

function findByNo(st: State, no: number): ParsedQuestion | null {
  for (let i = st.questions.length - 1; i >= 0; i--) if (st.questions[i].no === no) return st.questions[i];
  if (st.cur?.no === no) return st.cur;
  return null;
}

/** 정답을 붙인다. 읽지 못한 표기는 경고 + 정답 없음이고, 그래도 정답 모드로 넘어가 뒤의 `k) 해설` 줄이 새 문항이 되지 않게 한다 */
function applyAnswer(st: State, q: ParsedQuestion | null, a: AnswerValue, tail: string) {
  if (!q) return;
  const out = a.ords.filter((o) => o < 1 || o > 10);
  q.correct = [];
  if (a.bad.length) q.warnings.push(`${ANSWER_WARN} "${a.bad.join(", ")}": 구분자 없는 숫자는 읽지 않습니다 — 1, 3 처럼 쉼표로 나눠 쓰세요.`);
  else if (a.unclear) q.warnings.push(`${ANSWER_WARN} "${a.unclear.replace(/\s+/g, " ")}": 정답 목록으로 읽지 못했습니다 — 1, 3 처럼 쉼표로 나눠 쓰세요.`);
  else if (out.length) q.warnings.push(`${ANSWER_WARN}: 정답 번호 ${out.join(", ")} 가 범위를 벗어남`);
  else {
    q.correct = [...new Set(a.ords)].sort((x, y) => x - y);
    if (q.correct.length < a.ords.length) q.warnings.push(`${ANSWER_WARN}: 같은 번호가 여러 번 있어 한 번으로 읽었습니다 (${a.ords.join(", ")}).`);
    if (a.cut) {
      // 정답은 base 처럼 앞 번호만 두고, 복수 정답을 뜻했을 수 있으니 알리고 검토 필요로 둔다 (리뷰 PR #160 r2 I1)
      q.warnings.push(`${ANSWER_WARN}: 정답 ${q.correct.join(", ")} 뒤의 번호는 해설로 보았습니다 — 복수 정답이면 1, 3 처럼 쉼표로만 쓰세요.`);
      q.needsReview = true;
    }
  }
  st.mode = "answers";
  st.target = q;
  st.lastExplainOrd = null;
  const t = tail.trim();
  if (t) {
    const em = EXPLAIN.exec(t);
    st.pendingExplanation = (st.pendingExplanation ? st.pendingExplanation + "\n" : "") + (em ? em[1] : t);
  }
}

function appendText(st: State, text: string) {
  if (!text) return;
  if (st.mode === "answers" && st.target) {
    const hm = HINT.exec(text);
    if (hm) {
      st.target.hint = (st.target.hint ? st.target.hint + "\n" : "") + hm[1];
      st.lastExplainOrd = null;
      return;
    }
    const em = EXPLAIN.exec(text);
    if (em) {
      st.pendingExplanation = (st.pendingExplanation ? st.pendingExplanation + "\n" : "") + em[1];
      st.lastExplainOrd = null;
      return;
    }
    if (st.lastExplainOrd && st.target.choices[st.lastExplainOrd - 1]) {
      const c = st.target.choices[st.lastExplainOrd - 1];
      c.explanation = (c.explanation ?? "") + (c.explanation ? "\n" : "") + text;
      return;
    }
    st.pendingExplanation = (st.pendingExplanation ? st.pendingExplanation + "\n" : "") + text;
    return;
  }
  const q = st.cur;
  if (!q) return; // 머리말 등은 버린다
  const em = EXPLAIN.exec(text);
  if (em) {
    st.pendingExplanation = (st.pendingExplanation ? st.pendingExplanation + "\n" : "") + em[1];
    return;
  }
  const hm = HINT.exec(text);
  if (hm) {
    q.hint = (q.hint ? q.hint + "\n" : "") + hm[1];
    return;
  }
  if (q.choices.length) {
    const c = q.choices[q.choices.length - 1];
    c.text = c.text ? `${c.text} ${text}` : text;
  } else {
    q.prompt = q.prompt ? `${q.prompt}\n${text}` : text;
  }
}

function compactAnswer(st: State, no: number, a: AnswerValue) {
  const q = findByNo(st, no) ?? (startQuestion(st, no, ""), st.cur);
  applyAnswer(st, q, a, "");
}

function handleSegment(st: State, seg: Segment) {
  const { marker, text } = seg;

  // 정답 줄: "N. 정답: k번", "정답 ③", "답: 2", "정답: 1, 3", "Answer: BD"
  const am = ANSWER_WORD.test(text) ? answerOf(text, false) : null;
  if (am) {
    let q: ParsedQuestion | null;
    if (marker && marker.kind === "dot") {
      q = findByNo(st, marker.n);
      if (!q) {
        // 문제지 없이 정답지만 들어온 경우: 번호만 있는 빈 문항을 만든다
        startQuestion(st, marker.n, "");
        q = st.cur;
      }
    } else {
      q = st.cur;
    }
    applyAnswer(st, q, am, am.tail);
    return;
  }
  // 정답만 나열: "3. ④" (같은 파일은 예전처럼 한 자리 하나) / 정답지(별도 파일)에서는 "12. 1,3" · "12. BD" 도
  const compact = marker?.kind === "dot" && (st.keyOnly || ((st.mode === "answers" || findByNo(st, marker.n)) && SINGLE_COMPACT.test(text)));
  const cv = compact ? readAnswerValue(text.replace(COMPACT_LEAD, ""), true) : null;
  if (marker && cv) {
    compactAnswer(st, marker.n, cv);
    return;
  }

  if (!marker) {
    if (seg.lineStart) {
      const um = UNIT_HEADER.exec(text);
      if (um && (!st.cur || st.cur.choices.length >= 4 || st.mode === "answers") && !looksLikeQuestion(text)) {
        st.unitHint = +um[1];
        return;
      }
    }
    appendText(st, text);
    return;
  }

  // ---- answers 모드: "k) 해설" 은 해당 선지의 해설 ----
  if (st.mode === "answers" && st.target) {
    const t = st.target;
    if (marker.kind !== "dot" && marker.n >= 1 && marker.n <= 5 && t.choices[marker.n - 1]) {
      const c = t.choices[marker.n - 1];
      c.explanation = c.explanation ? `${c.explanation}\n${text}` : text;
      st.lastExplainOrd = marker.n;
      return;
    }
    if (marker.kind === "dot") {
      // 새 문항 시작 (문제지가 이어지는 경우)
      startQuestion(st, marker.n, text);
      return;
    }
    appendText(st, text);
    return;
  }

  // ---- questions 모드 ----
  const q = st.cur;
  const nextChoice = (q?.choices.length ?? 0) + 1;
  const nextQ = q?.no != null ? q.no + 1 : null;

  const isChoiceMarker = marker.kind !== "dot";
  if (isChoiceMarker) {
    if (!q) {
      // 문항 없이 선지가 먼저 나오면 번호 없는 문항으로 시작
      if (marker.n === 1 && seg.lineStart) {
        startQuestion(st, null, "");
        st.cur!.choices.push({ text, explanation: null });
        return;
      }
      return;
    }
    const complete = q.choices.length >= 4;
    if (marker.n === nextChoice && marker.n <= 5 && (seg.lineStart || marker.kind !== "plain")) {
      if (marker.kind === "plain") st.plainStyle = true;
      q.choices.push({ text, explanation: null });
      return;
    }
    if (marker.n === 1 && complete && seg.lineStart && marker.kind !== "plain") {
      // 선지 1)이 다시 시작 → 번호 없는 새 문항 (문항 번호가 빠진 메모)
      startQuestion(st, nextQ, "");
      st.cur!.choices.push({ text, explanation: null });
      return;
    }
    // 그 외는 본문 이어쓰기 (마커 원문을 복원)
    appendText(st, `${marker.kind === "wrapped" ? `(${marker.n})` : marker.kind === "paren" ? `${marker.n})` : marker.n} ${text}`.trim());
    return;
  }

  // "N." 마커
  if (!q) {
    startQuestion(st, marker.n, text);
    return;
  }
  const complete = q.choices.length >= 4;
  const ambiguousChoice =
    !complete && marker.n === nextChoice && marker.n <= 5 && !looksLikeQuestion(text) && seg.lineStart;
  if (ambiguousChoice && !(nextQ !== null && marker.n === nextQ && q.choices.length === 0)) {
    q.choices.push({ text, explanation: null });
    return;
  }
  if (seg.lineStart || (nextQ !== null && marker.n === nextQ && complete)) {
    if (!seg.lineStart || complete || q.choices.length === 0 || nextQ === null || marker.n === nextQ) {
      startQuestion(st, marker.n, text);
      return;
    }
  }
  appendText(st, `${marker.n}. ${text}`);
}

export function parseQuestionText(raw: string, opts: { mode?: "questions" | "answers" } = {}): ParseResult {
  const text = normalizeText(raw);
  const st: State = {
    questions: [],
    cur: null,
    mode: opts.mode ?? "questions",
    target: null,
    lastExplainOrd: null,
    unitHint: null,
    warnings: [],
    plainStyle: false,
    pendingExplanation: null,
    keyOnly: opts.mode === "answers",
  };
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (SEPARATOR.test(line)) continue;
    for (const piece of st.keyOnly ? splitKeyLine(line) : [line]) {
      const dash = st.keyOnly ? DASH_ANSWER.exec(piece) : null;
      const dv = dash ? readAnswerValue(dash[2], true) : null;
      if (dash && dv) compactAnswer(st, +dash[1], dv);
      else for (const seg of segmentLine(piece, st.keyOnly)) handleSegment(st, seg);
    }
  }
  finish(st);

  for (const q of st.questions) postProcess(q);
  return { questions: st.questions, warnings: st.warnings, format: st.questions.length ? "text" : "none" };
}

function postProcess(q: ParsedQuestion) {
  // 태그 (#태그)
  const tags = new Set<string>();
  q.prompt = q.prompt
    .replace(TAG, (_, t: string) => {
      tags.add(t);
      return "";
    })
    .replace(/\s+\n/g, "\n")
    .trim();
  q.tags = [...tags];
  // 배점 "(3점)"
  const pm = /[\[(](\d+(?:\.\d+)?)\s*점[\])]/.exec(q.prompt);
  if (pm) {
    q.points = +pm[1];
    q.prompt = q.prompt.replace(pm[0], "").trim();
  }
  // 선지는 채우거나 자르지 않는다 (2~10개는 저장 전 검증). 정답지만 읽은 문항(선지 0개)은 범위를 보지 않는다
  if (q.choices.length < 4) q.warnings.push(`선지가 ${q.choices.length}개뿐입니다. 확인이 필요합니다.`);
  if (q.choices.length && q.correct.some((o) => o > q.choices.length)) {
    q.warnings.push(`정답 번호(${q.correct.join(", ")})가 선지 수를 벗어납니다.`);
    q.correct = [];
  }
  if (!q.correct.length) q.warnings.push("정답이 없습니다. 미리보기에서 지정하세요.");
  if (!q.prompt) q.warnings.push("질문 본문이 비어 있습니다.");
}

/** 별도 정답·해설 텍스트를 문항 목록에 병합한다 (문항 번호 기준) */
export function mergeAnswerKey(questions: ParsedQuestion[], answerText: string): { merged: number; warnings: string[] } {
  const key = parseQuestionText(answerText, { mode: "answers" });
  const byNo = new Map<number, ParsedQuestion>();
  for (const q of questions) if (q.no !== null) byNo.set(q.no, q);
  let merged = 0;
  const warnings: string[] = [];
  // 정답지에서는 "k) 해설" 이 선지 없이 들어오므로 answers 모드에서 choices 에 쌓이지 않는다.
  // parseQuestionText(answers) 는 빈 문항 + correct 만 만들고 해설은 pendingExplanation→hint 로 간다.
  // 그래서 여기서는 원문을 직접 다시 훑어 선지별 해설을 뽑는다.
  const explanations = extractExplanations(answerText);
  for (const k of key.questions) {
    if (k.no === null) continue;
    const q = byNo.get(k.no);
    if (!q) {
      warnings.push(`정답지의 ${k.no}번에 해당하는 문항이 없습니다.`);
      continue;
    }
    const keyErrors = k.warnings.filter((w) => w.startsWith(ANSWER_WARN));
    for (const w of keyErrors) warnings.push(`정답지의 ${k.no}번: ${w}`);
    // 정답지 번호가 대상 문항의 선지 수를 넘으면 붙이지 않고 알린다 (리뷰 PR #159 사소 6)
    const out = q.choices.length ? k.correct.filter((o) => o > q.choices.length) : [];
    if (out.length) warnings.push(`정답지의 ${k.no}번: 정답 번호 ${out.join(", ")} 가 선지 ${q.choices.length}개를 벗어나 붙이지 않았습니다.`);
    else if (k.correct.length) {
      q.correct = k.correct;
      if (k.needsReview) q.needsReview = true;
      q.warnings = q.warnings.filter((w) => !w.startsWith("정답이 없습니다"));
      merged++;
    } else if (keyErrors.length && q.correct.length) {
      // 정답지가 읽지 못한 표기면 같은 파일에서 읽은 옛 정답을 남기지 않는다 (경고 + 정답 없음)
      q.correct = [];
      q.warnings.push("정답이 없습니다. 미리보기에서 지정하세요.");
    }
    const ex = explanations.get(k.no);
    if (ex) {
      for (const [ord, textE] of ex.perChoice) {
        const c = q.choices[ord - 1];
        if (c) c.explanation = c.explanation ? `${c.explanation}\n${textE}` : textE;
      }
      if (ex.general) q.explanation = q.explanation ? `${q.explanation}\n${ex.general}` : ex.general;
    }
  }
  return { merged, warnings };
}

/** 정답지 원문에서 문항별 "k) 해설" / "해설: …" 을 뽑는다 */
function extractExplanations(raw: string): Map<number, { perChoice: Map<number, string>; general: string | null }> {
  const out = new Map<number, { perChoice: Map<number, string>; general: string | null }>();
  let curNo: number | null = null;
  let lastOrd: number | null = null;
  const text = normalizeText(raw);
  for (const line of text.split("\n").flatMap(splitKeyLine)) {
    if (!line.trim() || SEPARATOR.test(line)) continue;
    const { marker, rest } = parseLeading(line);
    const dash = DASH_ANSWER.exec(line);
    const head = dash && readAnswerValue(dash[2], true) ? +dash[1] : marker?.kind === "dot" && answerOf(rest, true) ? marker.n : null;
    if (head !== null) {
      curNo = head;
      lastOrd = null;
      out.set(curNo, { perChoice: new Map(), general: null });
      const tail = dash ? "" : ANSWER_WORD.test(rest) ? answerOf(rest, false)?.tail.trim() : "";
      if (tail) {
        const e = out.get(curNo)!;
        const em = EXPLAIN.exec(tail);
        e.general = em ? em[1] : tail;
      }
      continue;
    }
    if (curNo === null) continue;
    const e = out.get(curNo)!;
    if (marker && marker.kind !== "dot" && marker.n >= 1 && marker.n <= 5) {
      e.perChoice.set(marker.n, (e.perChoice.get(marker.n) ? e.perChoice.get(marker.n) + "\n" : "") + rest.trim());
      lastOrd = marker.n;
      continue;
    }
    if (marker && marker.kind === "dot") {
      // 다른 번호의 시작 (정답 줄이 아님) → 무시
      curNo = null;
      continue;
    }
    const em = EXPLAIN.exec(rest);
    const t = em ? em[1] : rest.trim();
    if (lastOrd !== null && !em) {
      e.perChoice.set(lastOrd, e.perChoice.get(lastOrd) + "\n" + t);
    } else {
      e.general = e.general ? `${e.general}\n${t}` : t;
    }
  }
  return out;
}

const FILE_NO_SUFFIX = new RegExp(String.raw`${UNIT_NO_MARKED}\s*(?:강|차시|단원|과|회)`);
const FILE_NO_PREFIX = new RegExp(String.raw`(?:part|파트|day|unit)\s*[-_ ]?${UNIT_NO_MARKED}`, "i");

/**
 * 파일명에서 단원 번호 추출: 과목_26강.txt → 26, part5.txt → 5, 숫자가 하나뿐인 이름 → 그 숫자.
 * 연도("2022 개정", "24학년도")는 번호로 읽지 않고, 연도가 있는 이름은 표지(강·part…) 없이 숫자만으로 짐작하지 않는다
 * ("2024년 6월 모의평가" → null).
 */
export function unitNoFromFilename(name: string): number | null {
  const base = name.replace(/\.[a-z0-9]+$/i, "");
  const m = FILE_NO_SUFFIX.exec(base) ?? FILE_NO_PREFIX.exec(base);
  if (m) return +m[1];
  return soleUnitNo(base);
}
