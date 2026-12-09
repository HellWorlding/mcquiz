/**
 * 민감정보 마스킹 (UG14). 모델·임베딩으로 보내기 전, 저장하기 전에 패턴을 치환 표지로 바꾼다.
 * 순수 함수 — 원값은 반환값에도 남기지 않고(종류별 개수만), 로그·외부 호출도 없다.
 * 오탐은 허용한다(치환은 안전한 쪽). 다만 날짜·연도·문항 번호 같은 짧은 숫자는 남도록 숫자 자릿수·구분자를 요구한다.
 * 적용 순서가 곧 우선순위다: 키/토큰 → 이메일 → 주민번호 → 카드 → 전화 → 계좌 (앞에서 바뀐 표지는 숫자가 없어 뒤 패턴에 걸리지 않는다).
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

const D = String.raw`(?<![\d])`; // 앞이 숫자가 아님
const E = String.raw`(?![\d])`; // 뒤가 숫자가 아님

const SECRET = new RegExp(
  [
    String.raw`\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}`,
    String.raw`\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}`,
    String.raw`\bgithub_pat_[A-Za-z0-9_]{30,}`,
    String.raw`\bAKIA[0-9A-Z]{16}\b`,
    String.raw`\bAIza[0-9A-Za-z_-]{35}`,
    String.raw`\bxox[abprs]-[A-Za-z0-9-]{10,}`,
    String.raw`\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}`,
    String.raw`(?<=\bBearer\s)[A-Za-z0-9._~+/-]{20,}=*`,
  ].join("|"),
  "g",
);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// 생년월일 6자리(월 01~12, 일 01~31) + 성별 1~8 + 6자리. 하이픈 있으면 느슨하게, 없으면 13자리 연속.
const RRN = new RegExp(`${D}\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])[- ]?[1-8]\\d{6}${E}`, "g");
const CARD_GROUPED = new RegExp(`${D}\\d{4}([- ])\\d{4}\\1\\d{4}\\1\\d{3,4}${E}`, "g");
const CARD_PLAIN = new RegExp(`${D}\\d{15,16}${E}`, "g");
const PHONE = new RegExp(
  [
    String.raw`(?<![\d+])(?:\+82[- ]?)?0?1[016789][- ]?\d{3,4}[- ]?\d{4}${E}`,
    String.raw`(?<![\d+-])0(?:2|[3-6]\d)[-) ]\s?\d{3,4}-\d{4}${E}`,
    String.raw`(?<![\d+-])(?:15|16|18)\d{2}-\d{4}${E}`,
  ].join("|"),
  "g",
);
// 하이픈으로 나뉜 2~4 덩어리, 숫자 합 10~14자리 (날짜·문항 번호는 자릿수가 모자라 걸리지 않는다)
const ACCOUNT = new RegExp(`${D}\\d{2,6}(?:-\\d{2,8}){1,3}${E}`, "g");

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

type Step = { kind: MaskKind; re: RegExp; accept?: (m: string) => boolean };
const STEPS: readonly Step[] = [
  { kind: "secret", re: SECRET },
  { kind: "email", re: EMAIL },
  { kind: "rrn", re: RRN },
  { kind: "card", re: CARD_GROUPED },
  { kind: "card", re: CARD_PLAIN, accept: (m) => luhn(m) },
  { kind: "phone", re: PHONE },
  { kind: "account", re: ACCOUNT, accept: (m) => { const n = digitsOf(m).length; return n >= 10 && n <= 14; } },
];

/** 민감정보처럼 보이는 곳을 표지로 바꾸고 종류별 개수를 돌려준다. 같은 입력엔 같은 결과이며, 이미 가린 글에 다시 써도 바뀌지 않는다. */
export function maskSensitive(input: string): MaskResult {
  const counts: MaskCounts = { secret: 0, email: 0, rrn: 0, card: 0, phone: 0, account: 0 };
  let text = input;
  for (const { kind, re, accept } of STEPS) {
    text = text.replace(re, (m) => {
      if (accept && !accept(m)) return m;
      counts[kind] += 1;
      return MASK_TOKENS[kind];
    });
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { text, counts, total };
}

/** 사용자에게 보일 안내 문장. 개수만 말한다. */
export function maskNotice(total: number): string | null {
  return total > 0 ? `개인정보처럼 보이는 ${total}곳을 가렸어요.` : null;
}
