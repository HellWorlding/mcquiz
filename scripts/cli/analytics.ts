/**
 * analytics summary [--days N] · analytics pages [--days N] [--top N] · analytics audience [--days N]
 *   GA4 Data API 로 방문 통계를 읽는다(읽기만). 의존성 없이 서비스 계정 키로 토큰을 받아 REST 를 부른다.
 *   필요한 환경변수(.env.local, 값은 운영자가 넣는다):
 *     GA4_PROPERTY_ID           GA4 속성 번호(숫자, 측정 ID G-… 와 다르다)
 *     GA_SERVICE_ACCOUNT_FILE   서비스 계정 JSON 키 파일 경로(저장소 밖에 둔다)
 *   서비스 계정 이메일을 GA4 속성에 "뷰어" 로 추가해야 한다.
 *   audience 는 GA4 관리 → 맞춤 정의에 사용자 범위 측정기준 "audience" 를 등록해야 나온다(me·near·public).
 */
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { fail, intOption, parseArgs } from "./_io";

const USAGE = `사용법:
  analytics summary [--days N]          최근 N일(기본 7) 방문자·세션·페이지뷰, 날짜별
  analytics pages [--days N] [--top N]  최근 N일 많이 본 경로 (기본 상위 20)
  analytics audience [--days N]         기기 구분별(me 내 기기 · near 주변 · public 그 밖) 방문자·페이지뷰`;

type Key = { client_email: string; private_key: string };
type Row = { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] };

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

async function accessToken(key: Key): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({ iss: key.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = createSign("RSA-SHA256").update(`${head}.${claim}`).sign(key.private_key, "base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${sig}` }),
  });
  const j = (await res.json()) as { access_token?: string; error_description?: string; error?: string };
  if (!res.ok || !j.access_token) fail(`Google 토큰을 받지 못했습니다: ${j.error_description ?? j.error ?? res.status}`);
  return j.access_token;
}

async function runReport(property: string, token: string, body: object): Promise<Row[]> {
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = (await res.json()) as { rows?: Row[]; error?: { message?: string } };
  if (!res.ok) fail(`GA4 보고서를 읽지 못했습니다: ${j.error?.message ?? res.status}`);
  return j.rows ?? [];
}

const num = (r: Row, i: number) => Number(r.metricValues?.[i]?.value ?? 0);
const dim = (r: Row, i: number) => r.dimensionValues?.[i]?.value ?? "";

export async function run(argv: string[]): Promise<void> {
  const [sub, ...rest] = argv;
  if (sub !== "summary" && sub !== "pages" && sub !== "audience") fail(`analytics 하위 명령이 올바르지 않습니다.\n${USAGE}`);
  const p = parseArgs(rest, ["days", "top"]);
  const days = intOption(p, "days", 7) ?? 7;
  const top = intOption(p, "top", 20) ?? 20;
  if (days < 1 || days > 365) fail("--days 는 1~365 입니다.");
  const property = (process.env.GA4_PROPERTY_ID ?? "").trim();
  const keyFile = (process.env.GA_SERVICE_ACCOUNT_FILE ?? "").trim();
  if (!/^\d+$/.test(property) || !keyFile) fail("GA4_PROPERTY_ID(숫자)와 GA_SERVICE_ACCOUNT_FILE(키 파일 경로)이 .env.local 에 있어야 합니다.");
  let key: Key;
  try {
    key = JSON.parse(readFileSync(keyFile, "utf8")) as Key;
  } catch {
    fail(`서비스 계정 키 파일을 읽지 못했습니다: ${keyFile}`);
  }
  const token = await accessToken(key);
  // GA4 DateRange 는 양 끝을 포함한다: 오늘을 포함한 N일 = (N-1)일 전 ~ 오늘
  const dateRanges = [{ startDate: days === 1 ? "today" : `${days - 1}daysAgo`, endDate: "today" }];

  if (sub === "summary") {
    const metrics = [{ name: "activeUsers" }, { name: "newUsers" }, { name: "sessions" }, { name: "screenPageViews" }];
    const [total] = await runReport(property, token, { dateRanges, metrics });
    const byDate = await runReport(property, token, { dateRanges, metrics, dimensions: [{ name: "date" }], orderBys: [{ dimension: { dimensionName: "date" } }] });
    console.log(`최근 ${days}일 (GA4 속성 ${property})`);
    console.log(`  방문자 ${total ? num(total, 0) : 0} · 새 방문자 ${total ? num(total, 1) : 0} · 세션 ${total ? num(total, 2) : 0} · 페이지뷰 ${total ? num(total, 3) : 0}`);
    console.log("\n  날짜        방문자  세션  페이지뷰");
    for (const r of byDate) {
      const d = dim(r, 0);
      console.log(`  ${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}  ${String(num(r, 0)).padStart(6)}  ${String(num(r, 2)).padStart(4)}  ${String(num(r, 3)).padStart(8)}`);
    }
    return;
  }
  if (sub === "audience") {
    const rows = await runReport(property, token, { dateRanges, dimensions: [{ name: "customUser:audience" }], metrics: [{ name: "activeUsers" }, { name: "screenPageViews" }] });
    console.log(`최근 ${days}일 기기 구분별\n  구분      방문자  페이지뷰`);
    for (const r of rows) console.log(`  ${(dim(r, 0) || "(없음)").padEnd(8)}  ${String(num(r, 0)).padStart(6)}  ${String(num(r, 1)).padStart(8)}`);
    return;
  }
  const rows = await runReport(property, token, {
    dateRanges,
    dimensions: [{ name: "pagePath" }],
    metrics: [{ name: "screenPageViews" }, { name: "activeUsers" }],
    orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
    limit: top,
  });
  console.log(`최근 ${days}일 많이 본 경로 (상위 ${top})\n  페이지뷰  방문자  경로`);
  for (const r of rows) console.log(`  ${String(num(r, 0)).padStart(8)}  ${String(num(r, 1)).padStart(6)}  ${dim(r, 0)}`);
}
