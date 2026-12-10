import { describe, expect, it } from "vitest";
import { maskSensitive, maskNotice, MASK_TOKENS, type MaskKind } from "./masking";

type Sample = [raw: string, kind: MaskKind];
const SAMPLES: Record<string, Sample> = {
  rrn: ["900101-1234567", "rrn"],
  rrnPlain: ["9001012345678", "rrn"],
  rrnDot: ["900101.1234567", "rrn"],
  rrnFull: ["９００１０１－１２３４５６７", "rrn"],
  rrnNewline: ["900101-\n1234567", "rrn"],
  phone: ["010-1234-5678", "phone"],
  phonePlain: ["01012345678", "phone"],
  phoneDot: ["010.1234.5678", "phone"],
  phoneSpace: ["010 1234 5678", "phone"],
  phoneFull: ["０１０-１２３４-５６７８", "phone"],
  phoneNewline: ["010-1234-\n5678", "phone"],
  phoneZeroWidth: ["010-1234​-5678", "phone"],
  phoneIntl: ["+82 10-1234-5678", "phone"],
  phoneIntl2: ["82-10-1234-5678", "phone"],
  phoneIntl0: ["+82 (0)10-1234-5678", "phone"],
  phoneIntlLand: ["+82-2-123-4567", "phone"],
  landline: ["02-123-4567", "phone"],
  landlineParen: ["(02) 123-4567", "phone"],
  landline031: ["031-1234-5678", "phone"],
  email: ["hong.gildong+x@example.co.kr", "email"],
  emailIdn: ["hong@도메인.kr", "email"],
  emailKrTld: ["a@example.한국", "email"],
  emailUnderscore: ["a@b_c.com", "email"],
  emailFull: ["abc＠example.com", "email"],
  emailAt: ["abc[at]example.com", "email"],
  emailAtParen: ["abc (at) example.com", "email"],
  emailZeroWidth: ["a​@b.com", "email"],
  card: ["4111-1111-1111-1111", "card"],
  cardSpace: ["4111 1111 1111 1111", "card"],
  cardDot: ["4111.1111.1111.1111", "card"],
  cardPlain: ["4111111111111111", "card"],
  cardAmex: ["3782 822463 10005", "card"],
  card19: ["6212345678901234569", "card"],
  account: ["110-123-456789", "account"],
  account4: ["1002-123-456789", "account"],
  openai: ["sk-proj-abcdefghijklmnopqrstuvwx", "secret"],
  stripe: ["sk_live_abcdefghijklmnop", "secret"],
  github: ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", "secret"],
  aws: ["AKIAABCDEFGHIJKLMNOP", "secret"],
  jwt: ["eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.abcdefghijkl", "secret"],
  jwtShort: ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig", "secret"],
  pem: ["-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----", "secret"],
};

/** 원값의 6자 조각이 결과에 남지 않고, 결과에 숫자가 없다 */
function expectNoResidue(out: string, raw: string) {
  expect(out).not.toMatch(/\d/);
  const flat = raw.normalize("NFKC").replace(/[\s​]/g, "");
  for (let i = 0; i + 6 <= flat.length; i++) expect(out, flat.slice(i, i + 6)).not.toContain(flat.slice(i, i + 6));
}

describe("maskSensitive (UG14)", () => {
  for (const [name, [raw, kind]] of Object.entries(SAMPLES)) {
    it(`${name}: 치환하고 종류별로 센다, 원값 일부도 남지 않는다`, () => {
      const r = maskSensitive(`앞 ${raw} 뒤`);
      expect(r.text).toBe(`앞 ${MASK_TOKENS[kind]} 뒤`);
      expect(r.counts[kind]).toBe(1);
      expect(r.total).toBe(1);
      expectNoResidue(r.text, raw);
    });
  }

  it("키워드 뒤 값과 Bearer 값을 가린다(키워드는 남는다)", () => {
    expect(maskSensitive("password: hunter2").text).toBe(`password: ${MASK_TOKENS.secret}`);
    expect(maskSensitive("api_key=0123456789abcdef0123456789abcdef").text).toBe(`api_key=${MASK_TOKENS.secret}`);
    expect(maskSensitive("Authorization: Bearer abc.def.ghi").text).toBe(`Authorization: Bearer ${MASK_TOKENS.secret}`);
  });

  it("한글에 붙은 값도 가린다", () => {
    expect(maskSensitive("전화010-1234-5678입니다").text).toBe(`전화${MASK_TOKENS.phone}입니다`);
  });

  it("종류 겹침: 주민번호는 전화·계좌가 아니라 주민번호, 카드는 계좌가 아니라 카드, 전화는 계좌가 아니라 전화", () => {
    expect(maskSensitive("900101-1234567").counts).toMatchObject({ rrn: 1, phone: 0, account: 0 });
    expect(maskSensitive("4111-1111-1111-1111").counts).toMatchObject({ card: 1, account: 0 });
    expect(maskSensitive("010-1234-5678").counts).toMatchObject({ phone: 1, account: 0 });
  });

  it("여러 종류·같은 줄 반복도 정확히 센다", () => {
    const r = maskSensitive("a@b.com, 010-1111-2222, 010-3333-4444, 900101-1234567, c@d.org");
    expect(r.counts).toMatchObject({ email: 2, phone: 2, rrn: 1 });
    expect(r.total).toBe(5);
    expect(r.text).not.toMatch(/\d/);
    expect(maskSensitive("010-1111-2222 ".repeat(1000)).counts.phone).toBe(1000);
  });

  it("오탐 허용: 날짜·연도·문항 번호·점수·ISBN·수 범위·수열은 남는다", () => {
    const safe = [
      "2026-12-10에 시행", "2026년 12월 10일", "문항 12-3번", "제 1-2-3 항", "정답은 3번",
      "1,234,567원", "1234567", "3.141592", "시험 2026.12.10 14:30", "페이지 120-135", "1234-5678",
      "학번 20260101", "IP 192.168.0.1", "연도 1600-2000", "타임스탬프 1700000000000",
      "ISBN 978-89-6848-123-4", "ISBN 9780306406157", "ISBN 0-306-40615-2", "범위 100-200-300-400",
      "3.14-15-92653589", "코드 123456-7890123", "연도 1900-1950-2000-2050", "1-2-3-4-5-6-7-8-9-10",
      "표 12.5 / 3.75 / 100.25", "2026-12-10 2027-01-05 2027-02-01",
    ];
    for (const s of safe) {
      const r = maskSensitive(s);
      expect(r.text, s).toBe(s);
      expect(r.total, s).toBe(0);
    }
  });

  it("Luhn 이 틀린 16자리 연속·그룹 숫자는 카드로 보지 않는다", () => {
    expect(maskSensitive("4111111111111112").total).toBe(0);
    expect(maskSensitive("4111-1111-1111-1112").total).toBe(0);
  });

  it("가릴 게 없으면 입력 그대로: ①②③·㎡·10²·H₂O·㉠·ㄱㄴㄷ·전각 글자도 안 바뀐다", () => {
    const s = "①②③ ㉠ ㎡ x² 10² H₂O ㄱㄴㄷ ½ ℃ ㈜ ＡＢＣ１２ … ㉮";
    const r = maskSensitive(s);
    expect(r.text).toBe(s);
    expect(r.total).toBe(0);
  });

  it("가린 글에서도 구간 밖 기호는 그대로", () => {
    expect(maskSensitive("①㎡ 010-1234-5678 ㉠ H₂O").text).toBe(`①㎡ ${MASK_TOKENS.phone} ㉠ H₂O`);
    expect(maskSensitive("전각 ０１０－１２３４－５６７８ ㉠").text).toBe(`전각 ${MASK_TOKENS.phone} ㉠`);
    expect(maskSensitive("a\u200B@b.com ㎡").text).toBe(`${MASK_TOKENS.email} ㎡`);
  });

  it("이메일 뒤 조사·앞 한글을 삼키지 않는다", () => {
    expect(maskSensitive("메일: a@b.com입니다").text).toBe(`메일: ${MASK_TOKENS.email}입니다`);
    expect(maskSensitive("한글a@b.com").text).toBe(`한글${MASK_TOKENS.email}`);
    expect(maskSensitive("a@example.한국입니다").text).toBe(`${MASK_TOKENS.email}입니다`);
  });

  it("연속 @ 는 한 덩어리로 가린다", () => {
    const r = maskSensitive("a@b.com@c.com");
    expect(r.text).toBe(MASK_TOKENS.email);
    expect(r.counts.email).toBe(1);
  });

  it("값이 200자를 넘어도 끝까지 가린다", () => {
    expect(maskSensitive("Bearer " + "a".repeat(250)).text).toBe(`Bearer ${MASK_TOKENS.secret}`);
    expect(maskSensitive("password=" + "a".repeat(250)).text).toBe(`password=${MASK_TOKENS.secret}`);
  });

  it("따옴표 값은 닫는 따옴표까지, 이미 가린 키를 키워드가 다시 세지 않는다", () => {
    expect(maskSensitive('password: "hello world"').text).toBe(`password: ${MASK_TOKENS.secret}`);
    expect(maskSensitive('password: "ab c"').text).toBe(`password: ${MASK_TOKENS.secret}`);
    const r = maskSensitive("api_key=sk-proj-" + "a".repeat(300));
    expect(r.text).toBe(`api_key=${MASK_TOKENS.secret}`);
    expect(r.counts.secret).toBe(1);
  });

  it("JWT: 하이픈 뒤도 가리고, sk- 서명이 JWT 일부만 먼저 가리지 않는다", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.";
    expect(maskSensitive(`token-${jwt}abcdefghijklmnop`).text).toBe(`token-${MASK_TOKENS.secret}`);
    const r = maskSensitive(`x ${jwt}sk-${"a".repeat(39)}A y`);
    expect(r.text).toBe(`x ${MASK_TOKENS.secret} y`);
    expect(r.counts.secret).toBe(1);
  });

  it("따옴표 값: 이스케이프·500자 초과·이미 가린 키를 품은 값도 한 번만 센다", () => {
    expect(maskSensitive('password: "ab\\"cd ef"').text).toBe(`password: ${MASK_TOKENS.secret}`);
    expect(maskSensitive(`password: "${"a b ".repeat(300)}" 끝`).text).toBe(`password: ${MASK_TOKENS.secret} 끝`);
    const r = maskSensitive('api_key="sk-proj-' + "a".repeat(30) + ' abc"');
    expect(r.text).toBe(`api_key=${MASK_TOKENS.secret}`);
    expect(r.counts.secret).toBe(1);
  });

  it("완결된 개인 키 블록은 본문 줄이 짧아도 꼬리말까지 가린다", () => {
    expect(maskSensitive("-----BEGIN PRIVATE KEY-----\nabcdefgh\nijklmnop\n-----END PRIVATE KEY-----\n끝").text).toBe(`${MASK_TOKENS.secret}\n끝`);
  });

  it("개인 키: 본문이 300자 넘는 한 줄이어도 꼬리말까지 가린다", () => {
    const body = "A".repeat(320);
    expect(maskSensitive(`-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n끝`).text).toBe(`${MASK_TOKENS.secret}\n끝`);
    expect(maskSensitive(`-----BEGIN PRIVATE KEY-----\n${body}\n끝`).text).toBe(`${MASK_TOKENS.secret}\n끝`);
  });

  it("개인 키: 들여쓴 300자 넘는 본문 줄도 가린다", () => {
    const body = " \t" + "A".repeat(320);
    expect(maskSensitive(`-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n끝`).text).toBe(`${MASK_TOKENS.secret}\n끝`);
  });

  it("Bearer 뒤 공백이 여럿이어도, JWT 헤더에 '-' 가 있어도 가린다", () => {
    expect(maskSensitive("Authorization: Bearer   abc.def.ghi").text).toBe(`Authorization: Bearer   ${MASK_TOKENS.secret}`);
    expect(maskSensitive("eyJhbGci-OiJIUzI1.eyJzdWIiOiIxMjMifQ.abcdefghijkl").text).toBe(MASK_TOKENS.secret);
  });

  it("Bearer 는 대소문자 무시, 공백·탭 개수 제한 없음", () => {
    expect(maskSensitive("bearer \t" + " ".repeat(30) + "abc.def.ghi").text).toBe(`bearer \t${" ".repeat(30)}${MASK_TOKENS.secret}`);
    expect(maskSensitive("BEARER abc.def.ghi").text).toBe(`BEARER ${MASK_TOKENS.secret}`);
  });

  it("Luhn 을 우연히 통과하는 연도 나열은 남긴다", () => {
    expect(maskSensitive("연도 1800-1900-2000-2100").total).toBe(0);
  });

  it("개인 키: 긴 본문·꼬리말 없는 본문은 가리고, 머리말만 언급한 설명 뒤 글은 남긴다", () => {
    const body = ("A".repeat(64) + "\n").repeat(300) + "abcd==";
    expect(maskSensitive(`x -----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY----- y`).text).toBe(`x ${MASK_TOKENS.secret} y`);
    expect(maskSensitive(`x -----BEGIN PRIVATE KEY-----\n${body}\n다음 글`).text).toBe(`x ${MASK_TOKENS.secret}\n다음 글`);
    expect(maskSensitive(`-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,ABCDEF\n\n${body}`).text).toBe(MASK_TOKENS.secret);
    const prose = "PEM 은 -----BEGIN PRIVATE KEY----- 로 시작한다.\n문제 1번 다음 중 옳은 것은?\n1) 가\n2) 나";
    expect(maskSensitive(prose).text).toBe(prose.replace("-----BEGIN PRIVATE KEY-----", MASK_TOKENS.secret));
  });

  it("대표번호는 가리고 연도 범위는 남긴다", () => {
    for (const n of ["1588-1234", "1577-0000", "1544-9999"]) expect(maskSensitive(n).text, n).toBe(MASK_TOKENS.phone);
    for (const s of ["1600-2000", "1500-1800년", "1600~2000", "1900-1950-2000-2050"]) expect(maskSensitive(s).text, s).toBe(s);
  });

  it("치환본에 다시 적용해도 그대로이고 개수는 0", () => {
    const once = maskSensitive("x@y.com 010-1234-5678 110-123-456789 password: hunter2");
    const twice = maskSensitive(once.text);
    expect(twice.text).toBe(once.text);
    expect(twice.total).toBe(0);
  });

  it("빈 글", () => {
    expect(maskSensitive("")).toEqual({ text: "", counts: { secret: 0, email: 0, rrn: 0, card: 0, phone: 0, account: 0 }, total: 0 });
  });

  it("안내 문장은 개수만 담는다", () => {
    expect(maskNotice(0)).toBeNull();
    expect(maskNotice(3)).toBe("개인정보처럼 보이는 3곳을 가렸어요.");
  });
});

describe("maskSensitive 성능 (200만 자 최악 입력, 패턴당 3초 이내)", () => {
  const unit: Record<string, string> = {
    a: "a", digit: "1", hyphenGroups: "12-", zeroOne: "01", eyJ: "eyJ", eyJdash: "eyJ-", bearerLong: "Bearer aaaaaaaaaaaaaaaa", kwQuote: "password: \"", pemOneLine: "-----BEGIN PRIVATE KEY-----", pemEndless: "-----END ", eyJdots: "eyJaaaaaaaa.", sk: "sk-", at: "@", aAt: "a@", dots: "a.", atDomain: "a@a.",
    pem: "-----BEGIN PRIVATE KEY-----", pemHalf: "-----BEGIN ", bearer: "Bearer ", token: "token:", plus82: "+82 ", paren: "(", zeroHyphen: "0-",
    space: " ", dot: ".", hyphen: "-", atWord: "[at]", digitsSpace: "1 ", cardLike: "1234 ", phoneLike: "010-", rrnLike: "900101-", fullWidth: "０", mixed: "a@b.c d-1.", zw: "0\u200B", svc: "1588-", manyAt: "a@b.com@",
  };
  for (const [name, u] of Object.entries(unit)) {
    it(name, () => {
      const input = u.repeat(Math.ceil(2_000_000 / u.length));
      const t = performance.now();
      maskSensitive(input);
      expect(performance.now() - t).toBeLessThan(3000);
    });
  }
});
