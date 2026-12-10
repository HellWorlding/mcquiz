/**
 * 민감정보 마스킹 (UG14). 모델·임베딩으로 보내기 전, 저장하기 전에 패턴을 치환 표지로 바꾼다.
 * 순수 함수 — 원값은 반환값에도 남기지 않고(종류별 개수만), 로그·외부 호출도 없다.
 *
 * 탐지용 사본: 원문과 길이를 맞춘 사본(전각 U+FF01~FF5E → 반각, 전각 공백 → 공백)에서 위치를 찾고, 제로폭·소프트 하이픈은 사본에서 빼되
 * 위치 대응표로 원문 구간을 구한다. 치환은 **원문의 그 구간만** 바꾼다. 가릴 게 없으면 입력을 그대로(같은 문자열) 돌려준다.
 * NFKC 전체 정규화는 하지 않는다(①·㎡·10²·H₂O·㉠ 같은 학습 기호를 훼손하므로).
 *
 * 성능: 모든 정규식은 (a) 시작 위치에 앞 경계(lookbehind)나 고정 리터럴이 있고 (b) 반복에 상한이 있어
 * 입력 길이에 선형이다. 이메일은 정규식 대신 `@` 위치에서 좌우로 넓히는 수동 스캔이다. 최악 입력 성능은 테스트로 고정한다.
 *
 * 오탐은 허용한다(치환은 안전한 쪽). 다만 날짜·연도·문항 번호·ISBN·수 범위 같은 학습 내용이 깨지지 않도록
 * 카드는 Luhn, 계좌는 하이픈 3~4덩어리·총 11~14자리·ISBN 접두 제외로 좁혔다. 하이픈 없는 연속 숫자 계좌는 가리지 않는다(제품 결정 필요).
 * 적용 순서가 곧 우선순위다: 키/토큰 → 이메일 → 주민번호 → 카드 → 전화 → 계좌 (바뀐 표지는 숫자가 없어 뒤 패턴에 걸리지 않는다).
 */

export type MaskKind = "secret" | "email" | "rrn" | "card" | "phone" | "account";

export const MASK_TOKENS: Readonly<Record<MaskKind, string>> = {
  secret: "[키·토큰 가림]",
  email: "[이메일 가림]",
  rrn: "[주민번호 가림]",
  card: "[카드번호 가림]",
  phone: "[전화번호 가림]",
  account: "[계좌번호 가림]",
};

export type MaskCounts = Record<MaskKind, number>;
export type MaskResult = { text: string; counts: MaskCounts; total: number };

const NOT_DIGIT = String.raw`(?<!\d)`;
const END = String.raw`(?!\d)`;
/** 숫자 사이 구분: 공백·줄바꿈·점·하이픈류(‐‑‒–—―−) 최대 2자 */
const SEP = String.raw`[\s.\-‐-―−]{0,2}`;
const SEP1 = String.raw`[\s.\-‐-―−]{1,2}`;
const KEYCH = "A-Za-z0-9_-";

const SECRET = new RegExp(
  `(?<![A-Za-z0-9_])(?:${[
    String.raw`sk-(?:proj-|ant-)?[${KEYCH}]{20,}`,
    String.raw`(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}`,
    String.raw`(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}`,
    String.raw`github_pat_[A-Za-z0-9_]{30,}`,
    String.raw`AKIA[0-9A-Z]{16}(?![A-Za-z0-9])`,
    String.raw`AIza[${KEYCH}]{35}`,
    String.raw`xox[abprs]-[A-Za-z0-9-]{10,}`,
  ].join("|")})`,
  "g",
);
// JWT: 첫 마디(헤더)는 200자 상한을 둬 `eyJ-eyJ-…` 반복에서 후보마다 끝까지 읽지 않게 하고(선형), 앞 경계는 `-` 를 허용한다. SECRET 보다 먼저 돈다.
const JWT = new RegExp(`(?<![A-Za-z0-9_])eyJ[${KEYCH}]{5,200}\\.[${KEYCH}]{2,}\\.[${KEYCH}]+`, "g");
// 스킴은 대소문자 무시, 뒤 공백·탭은 개수 제한 없이 한 번에 소비하고 값만 가린다(리터럴로 시작하므로 선형)
const BEARER = /(\bBearer[ \t]+)([A-Za-z0-9._~+/-]{8,}=*)/gi;
// 키워드 뒤 값. 값 6자 이상(짧은 "token = 5" 같은 글은 남긴다)
const KEYWORD = /((?<![A-Za-z0-9_])(?:api[_-]?key|api[_-]?secret|secret|access[_-]?token|token|passw(?:or)?d|passwd|pwd)\s{0,3}[:=]\s{0,3})("(?:[^"\\\n\uE000]|\\[^\n\uE000])+"|'(?:[^'\\\n\uE000]|\\[^\n\uE000])+'|[^\s\uE000]{6,})/gi;
const PEM_HEAD = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----/;
const PEM_TAIL = /^-----END [A-Z ]{0,30}PRIVATE KEY-----/;

// 생년월일 6자리(월 01~12, 일 01~31) + 성별 1~8 + 6자리
const RRN = new RegExp(`${NOT_DIGIT}\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])${SEP}[1-8]\\d{6}${END}`, "g");
const CARD_GROUPED = new RegExp(`${NOT_DIGIT}\\d{4}${SEP1}(?:\\d{4}${SEP1}\\d{4}${SEP1}\\d{1,7}|\\d{6}${SEP1}\\d{4,5})${END}`, "g");
const CARD_PLAIN = new RegExp(`${NOT_DIGIT}\\d{15,19}${END}`, "g");
const MOBILE = `1[016789]${SEP}\\d{3,4}${SEP}\\d{4}`;
const LAND = `(?:2|[3-6]\\d)\\)?${SEP}\\d{3,4}${SEP}\\d{4}`;
const PHONE = new RegExp(
  [
    `(?<![\\d+])0${MOBILE}${END}`,
    `(?<![\\d+])\\+?82${SEP}(?:\\(0\\)\\s?)?0?(?:${MOBILE}|\\(?${LAND})${END}`,
    `(?<![\\d+-])\\(?0${LAND}${END}`,
  ].join("|"),
  "g",
);
// 대표번호(1588-1234 꼴). 앞이 `-`·`~`이거나 뒤가 연도(1500~2100, 앞 수 이상)인 연도 범위는 남긴다.
const SERVICE = /(?<![\d+~\-\u2010-\u2015])(?:15|16|18)\d{2}-\d{4}(?!\d)/g;
// 하이픈으로 나뉜 3~4 덩어리, 총 11~14자리
const ACCOUNT = /(?<![\d.-])\d{3,6}-\d{2,6}-\d{4,8}(?:-\d{1,3})?(?![\d-])/g;

const ZERO_WIDTH = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;
const FULLWIDTH = /[\uFF01-\uFF5E\u3000]/g;
const AT = /@|\s?[[(]at[\])]\s?/gi;
const LOCAL = /[A-Za-z0-9._%+-]/;
const DOMAIN = /[A-Za-z0-9._\u3131-\u318E\uAC00-\uD7A3-]/;
const FILL = "\uE000";

type Span = [start: number, end: number, kind: MaskKind];
type Work = { text: string; spans: Span[]; counts: MaskCounts };

function luhn(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (dbl) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

/** 1500~2100 의 네 자리 수가 오름차순으로 이어진 열(연도 나열)이면 카드가 아니다 */
function isYearRun(m: string): boolean {
  const g = m.split(/[^\d]+/).filter(Boolean).map(Number);
  return g.length >= 3 && g.every((n, i) => n >= 1500 && n <= 2100 && (i === 0 || n >= g[i - 1]));
}

const digitsOf = (s: string) => s.replace(/\D/g, "");

/** 구간들(오름차순·겹치지 않음)을 같은 길이의 채움 문자로 덮고 기록한다(뒤 단계가 다시 잡지 못하게, 인덱스는 그대로). */
function coverMany(w: Work, found: [number, number][], kind: MaskKind): void {
  if (!found.length) return;
  let out = "";
  let last = 0;
  for (const [s, e] of found) {
    out += w.text.slice(last, s) + FILL.repeat(e - s);
    last = e;
    w.spans.push([s, e, kind]);
  }
  w.counts[kind] += found.length;
  w.text = out + w.text.slice(last);
}

/** 정규식으로 찾은 구간을 덮는다. valueGroup 이면 첫 그룹(키워드 접두)을 뺀 값만 덮는다. */
function coverRe(w: Work, re: RegExp, kind: MaskKind, accept?: (m: string) => boolean, valueGroup = false): void {
  const found: [number, number][] = [];
  for (const m of w.text.matchAll(re)) {
    if (accept && !accept(m[0])) continue;
    found.push([m.index + (valueGroup ? m[1].length : 0), m.index + m[0].length]);
  }
  coverMany(w, found, kind);
}

/** 도메인 파싱: from 부터 읽어 끝 위치(배타)를 돌려준다. 실패하면 -1. 최상위 마디는 ASCII 글자(또는 `한국`)까지만 취한다. */
function parseDomain(text: string, from: number): number {
  let r = from;
  while (r < text.length && DOMAIN.test(text[r])) r++;
  while (r > from && (text[r - 1] === "." || text[r - 1] === "-")) r--;
  const domain = text.slice(from, r);
  const dot = domain.lastIndexOf(".");
  if (dot < 1 || /^[._-]/.test(domain)) return -1;
  const tld = domain.slice(dot + 1);
  const ascii = /^[A-Za-z]{2,}/.exec(tld);
  if (ascii) return from + dot + 1 + ascii[0].length;
  if (tld.startsWith("한국")) return from + dot + 3;
  return -1;
}

/** 이메일: `@`(또는 [at]·(at)) 위치에서 좌우로 넓힌다. 정규식 백트래킹 없음. 로컬 파트는 ASCII, `a@b.com@c.com` 은 한 덩어리. */
function maskEmails(w: Work): void {
  let last = 0;
  const found: [number, number][] = [];
  for (const m of w.text.matchAll(AT)) {
    const s = m.index;
    if (s < last) continue;
    let l = s;
    while (l > last && LOCAL.test(w.text[l - 1])) l--;
    if (l === s) continue;
    let r = parseDomain(w.text, s + m[0].length);
    if (r < 0) continue;
    while (w.text[r] === "@") {
      const r2 = parseDomain(w.text, r + 1);
      if (r2 < 0) break;
      r = r2;
    }
    found.push([l, r]);
    last = r;
  }
  coverMany(w, found, "email");
}

const B64_RUN = /[ \t]*[A-Za-z0-9+/=]{301,}/y;
const LINE_REST = /[ \t\r]*(?:\n|$)/y;

/** pos 에서 시작하는 300자 넘는 base64 한 줄이면 그 줄의 (본문 끝, 다음 줄 시작), 아니면 null. 길어도 한 번만 읽고 소비한다. */
function longBase64Line(text: string, pos: number): { bodyEnd: number; next: number } | null {
  B64_RUN.lastIndex = pos;
  const m = B64_RUN.exec(text);
  if (!m) return null;
  const bodyEnd = pos + m[0].length;
  LINE_REST.lastIndex = bodyEnd;
  const r = LINE_REST.exec(text);
  return r ? { bodyEnd, next: bodyEnd + r[0].length } : null;
}

/**
 * 머리말 뒤 본문 끝 위치. Proc-Type·DEK-Info 헤더 줄과 base64 꼴 줄(연속)만 소비하고, 바로 이어진 꼬리말이 있으면 포함한다.
 * 본문 꼴이 없으면 머리말만 가린다(설명 문장 뒤의 학습 내용을 지우지 않는다). 줄을 한 번씩만 읽으므로 선형.
 */
function pemBodyEnd(text: string, from: number): number {
  let end = from;
  let pos = from;
  let big = false;
  while (pos < text.length) {
    const long = longBase64Line(text, pos);
    if (long) {
      big = true;
      end = long.bodyEnd;
      pos = long.next;
      continue;
    }
    // 줄은 300자 창 안에서만 찾는다(개행 없는 긴 글에서 머리말마다 끝까지 훑지 않게)
    const win = text.slice(pos, pos + 301);
    let rel = win.indexOf("\n");
    if (rel < 0) {
      if (win.length > 300) break;
      rel = win.length;
    }
    const raw = win.slice(0, rel);
    const line = raw.trim();
    if (line !== "") {
      if (/^(?:Proc-Type|DEK-Info):/.test(line)) {
        end = pos + raw.trimEnd().length;
      } else if (/^[A-Za-z0-9+/=]{16,}$/.test(line)) {
        big = true;
        end = pos + raw.trimEnd().length;
      } else if (/^[A-Za-z0-9+/=]+$/.test(line)) {
        // 짧은 본문 줄: 큰 줄이 앞서 있거나 꼬리말이 이어질 때만 본문으로 친다(꼬리말은 아래에서 확정)
        if (big && line.length >= 4) end = pos + raw.trimEnd().length;
        else if (!big) {
          const tailEnd = tailAfter(text, pos + rel + 1);
          if (tailEnd >= 0) return tailEnd;
          break;
        }
      } else {
        const tail = PEM_TAIL.exec(line);
        if (tail) end = pos + raw.indexOf("-----END ") + tail[0].length;
        break;
      }
    }
    pos += rel + 1;
  }
  return end;
}

/** from 부터 base64 꼴 줄만 건너뛰어 꼬리말이 나오면 그 끝, 아니면 -1. */
function tailAfter(text: string, from: number): number {
  let pos = from;
  while (pos < text.length) {
    const long = longBase64Line(text, pos);
    if (long) {
      pos = long.next;
      continue;
    }
    const win = text.slice(pos, pos + 301);
    let rel = win.indexOf("\n");
    if (rel < 0) {
      if (win.length > 300) return -1;
      rel = win.length;
    }
    const raw = win.slice(0, rel);
    const line = raw.trim();
    if (line !== "") {
      const tail = PEM_TAIL.exec(line);
      if (tail) return pos + raw.indexOf("-----END ") + tail[0].length;
      if (!/^[A-Za-z0-9+/=]+$/.test(line)) return -1;
    }
    pos += rel + 1;
  }
  return -1;
}

/** 개인 키 블록: 머리말과 이어진 본문(·꼬리말). */
function maskPem(w: Work): void {
  const text = w.text;
  let pos = 0;
  const found: [number, number][] = [];
  for (;;) {
    const i = text.indexOf("-----BEGIN ", pos);
    if (i < 0) break;
    const head = PEM_HEAD.exec(text.slice(i, i + 80));
    if (!head || head.index !== 0) {
      pos = i + 11;
      continue;
    }
    const bodyStart = i + head[0].length;
    const end = pemBodyEnd(text, bodyStart);
    found.push([i, end]);
    pos = end;
  }
  coverMany(w, found, "secret");
}

/** 탐지용 사본과 사본→원문 대응표(제로폭을 뺀 경우만). */
function detectionCopy(input: string): { copy: string; map: Int32Array | null } {
  let copy = input;
  if (FULLWIDTH.test(copy)) {
    FULLWIDTH.lastIndex = 0;
    copy = copy.replace(FULLWIDTH, (c) => (c === "\u3000" ? " " : String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
  }
  FULLWIDTH.lastIndex = 0;
  ZERO_WIDTH.lastIndex = 0;
  if (!ZERO_WIDTH.test(copy)) return { copy, map: null };
  ZERO_WIDTH.lastIndex = 0;
  const map = new Int32Array(copy.length);
  const parts: string[] = [];
  let k = 0;
  let from = 0;
  const push = (to: number) => {
    for (let i = from; i < to; i++) map[k++] = i;
    parts.push(copy.slice(from, to));
  };
  for (const m of copy.matchAll(ZERO_WIDTH)) {
    push(m.index);
    from = m.index + 1;
  }
  push(copy.length);
  return { copy: parts.join(""), map: map.subarray(0, k) };
}

/**
 * 민감정보처럼 보이는 곳을 표지로 바꾸고 종류별 개수를 돌려준다. 같은 입력엔 같은 결과.
 * 가릴 게 없으면 text 는 입력과 같다. 이미 가린 글에 다시 써도 바뀌지 않는다(표지에 숫자·키 꼴이 없는 동안).
 */
export function maskSensitive(input: string): MaskResult {
  const { copy, map } = detectionCopy(input);
  const w: Work = { text: copy, spans: [], counts: { secret: 0, email: 0, rrn: 0, card: 0, phone: 0, account: 0 } };

  maskPem(w);
  coverRe(w, KEYWORD, "secret", undefined, true); // 값 전체(따옴표 포함)를 먼저 확보 — 안의 키가 따로 잡혀 겹치지 않게
  coverRe(w, JWT, "secret"); // SECRET 이 서명 일부를 먼저 가리지 않게
  coverRe(w, SECRET, "secret");
  coverRe(w, BEARER, "secret", undefined, true);
  maskEmails(w);
  coverRe(w, RRN, "rrn");
  coverRe(w, CARD_GROUPED, "card", (m) => { const d = digitsOf(m); return d.length >= 14 && luhn(d) && !isYearRun(m); });
  coverRe(w, CARD_PLAIN, "card", (m) => luhn(m));
  coverRe(w, PHONE, "phone");
  coverRe(w, SERVICE, "phone", (m) => {
    const [a, b] = m.split("-").map(Number);
    return !(b >= a && b <= 2100);
  });
  coverRe(w, ACCOUNT, "account", (m) => {
    const d = digitsOf(m);
    return d.length >= 11 && d.length <= 14 && !/^97[89]/.test(d);
  });

  const counts = w.counts;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (total === 0) return { text: input, counts, total };

  const spans = [...w.spans].sort((a, b) => a[0] - b[0]);
  let out = "";
  let last = 0;
  for (const [s, e, kind] of spans) {
    const os = map ? map[s] : s;
    const oe = map ? map[e - 1] + 1 : e;
    if (os < last) {
      last = Math.max(last, oe); // 겹침 방어(설계상 없음): 표지를 더 늘리지 않고 구간만 넓힌다
      continue;
    }
    out += input.slice(last, os) + MASK_TOKENS[kind];
    last = oe;
  }
  return { text: out + input.slice(last), counts, total };
}

/** 사용자에게 보일 안내 문장. 개수만 말한다. */
export function maskNotice(total: number): string | null {
  return total > 0 ? `개인정보처럼 보이는 ${total}곳을 가렸어요.` : null;
}
