/**
 * 민감정보 마스킹 (UG14). 모델·임베딩으로 보내기 전, 저장하기 전에 패턴을 치환 표지로 바꾼다.
 * 순수 함수 — 원값은 반환값에도 남기지 않고(종류별 개수만), 로그·외부 호출도 없다.
 *
 * 전처리: 반환 텍스트는 NFKC 로 정규화하고 제로폭·소프트 하이픈을 지운 것이다(전각 숫자·`＠`·`－` 변형을 잡으려고).
 * 그래서 가릴 게 없어도 저장 텍스트가 원문과 조금 다를 수 있다(전각→반각, 합자 풀기).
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
    String.raw`eyJ[${KEYCH}]{5,}\.[${KEYCH}]{2,}\.[${KEYCH}]+`,
  ].join("|")})`,
  "g",
);
const BEARER = /(?<=\bBearer\s)[A-Za-z0-9._~+/-]{8,200}=*/g;
// 키워드 뒤 값. 값 6자 이상(짧은 "token = 5" 같은 글은 남긴다)
const KEYWORD = /((?<![A-Za-z0-9_])(?:api[_-]?key|api[_-]?secret|secret|access[_-]?token|token|passw(?:or)?d|passwd|pwd)\s{0,3}[:=]\s{0,3})(\S{6,200})/gi;
const PEM_HEAD = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----/;
const PEM_WINDOW = 8000;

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
// 하이픈으로 나뉜 3~4 덩어리, 총 11~14자리
const ACCOUNT = /(?<![\d.-])\d{3,6}-\d{2,6}-\d{4,8}(?:-\d{1,3})?(?![\d-])/g;

const ZERO_WIDTH = /[­​-‍⁠﻿]/g;
const AT = /@|\s?[[(]at[\])]\s?/gi;
const LOCAL = /[\p{L}\p{N}._%+-]/u;
const DOMAIN = /[\p{L}\p{N}._-]/u;
const LETTERS = /^\p{L}{2,}$/u;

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

const digitsOf = (s: string) => s.replace(/\D/g, "");

/** 이메일: `@`(또는 [at]·(at)) 위치에서 좌우로 넓힌다. 정규식 백트래킹 없음. */
function maskEmails(text: string): { text: string; count: number } {
  let out = "";
  let last = 0;
  let count = 0;
  for (const m of text.matchAll(AT)) {
    const s = m.index;
    if (s < last) continue;
    const e = s + m[0].length;
    let l = s;
    while (l > last && LOCAL.test(text[l - 1])) l--;
    let r = e;
    while (r < text.length && DOMAIN.test(text[r])) r++;
    while (r > e && (text[r - 1] === "." || text[r - 1] === "-")) r--;
    const domain = text.slice(e, r);
    const dot = domain.lastIndexOf(".");
    if (l === s || dot < 1 || !LETTERS.test(domain.slice(dot + 1)) || /^[._-]/.test(domain)) continue;
    out += text.slice(last, l) + MASK_TOKENS.email;
    last = r;
    count++;
  }
  return { text: out + text.slice(last), count };
}

/** 개인 키 블록: 머리말부터 꼬리말(없으면 8000자)까지 통째로. 창 크기로 자르므로 선형. */
function maskPem(text: string): { text: string; count: number } {
  let out = "";
  let pos = 0;
  let count = 0;
  for (;;) {
    const i = text.indexOf("-----BEGIN ", pos);
    if (i < 0) break;
    const head = PEM_HEAD.exec(text.slice(i, i + 80));
    if (!head || head.index !== 0) {
      out += text.slice(pos, i + 11);
      pos = i + 11;
      continue;
    }
    const bodyStart = i + head[0].length;
    const window = text.slice(bodyStart, bodyStart + PEM_WINDOW);
    const tail = /-----END [A-Z ]{0,30}PRIVATE KEY-----/.exec(window);
    const end = tail ? bodyStart + tail.index + tail[0].length : bodyStart + window.length;
    out += text.slice(pos, i) + MASK_TOKENS.secret;
    pos = end;
    count++;
  }
  return { text: out + text.slice(pos), count };
}

function sub(text: string, re: RegExp, token: string, accept?: (m: string) => boolean): { text: string; count: number } {
  let count = 0;
  const out = text.replace(re, (m) => {
    if (accept && !accept(m)) return m;
    count++;
    return token;
  });
  return { text: out, count };
}

/** 민감정보처럼 보이는 곳을 표지로 바꾸고 종류별 개수를 돌려준다. 같은 입력엔 같은 결과이며, 이미 가린 글에 다시 써도 바뀌지 않는다(표지에 숫자·키 꼴이 없는 동안). */
export function maskSensitive(input: string): MaskResult {
  const counts: MaskCounts = { secret: 0, email: 0, rrn: 0, card: 0, phone: 0, account: 0 };
  let text = input.normalize("NFKC").replace(ZERO_WIDTH, "");
  const run = (kind: MaskKind, r: { text: string; count: number }) => {
    text = r.text;
    counts[kind] += r.count;
  };

  run("secret", maskPem(text));
  run("secret", sub(text, SECRET, MASK_TOKENS.secret));
  run("secret", sub(text, BEARER, MASK_TOKENS.secret));
  {
    let n = 0;
    text = text.replace(KEYWORD, (_m, pre: string) => {
      n++;
      return pre + MASK_TOKENS.secret;
    });
    counts.secret += n;
  }
  run("email", maskEmails(text));
  run("rrn", sub(text, RRN, MASK_TOKENS.rrn));
  run("card", sub(text, CARD_GROUPED, MASK_TOKENS.card, (m) => { const d = digitsOf(m); return d.length >= 14 && luhn(d); }));
  run("card", sub(text, CARD_PLAIN, MASK_TOKENS.card, (m) => luhn(m)));
  run("phone", sub(text, PHONE, MASK_TOKENS.phone));
  run("account", sub(text, ACCOUNT, MASK_TOKENS.account, (m) => {
    const d = digitsOf(m);
    return d.length >= 11 && d.length <= 14 && !/^97[89]/.test(d);
  }));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { text, counts, total };
}

/** 사용자에게 보일 안내 문장. 개수만 말한다. */
export function maskNotice(total: number): string | null {
  return total > 0 ? `개인정보처럼 보이는 ${total}곳을 가렸어요.` : null;
}
