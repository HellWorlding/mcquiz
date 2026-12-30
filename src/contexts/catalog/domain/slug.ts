/**
 * 주소 키워드(Slug): 대분류 > 과목 > 단원 > 레슨 주소에 쓰는 영어 키워드 (순수).
 * 새 항목의 기본값은 DB 트리거(catalog.slug_base)가 같은 규칙으로 만든다 — 규칙을 바꾸면 SQL 도 같이 바꾼다.
 */
export type SlugKind = "category" | "subject" | "unit" | "lesson";
export const SLUG_KINDS: readonly SlugKind[] = ["category", "subject", "unit", "lesson"];
export const SLUG_MAX = 60;
const WORDS_MAX = 4;
const WORDS_CHARS = 40;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** JS \s 와 Postgres \s 가 다르므로 유니코드 공백을 먼저 보통 공백으로 바꾸고, 공백·숫자는 명시한다 (SQL 과 같은 문자 집합) */
const UNICODE_SPACE = /[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/g;
const LEAD_NO = /^[ \t\n\v\f\r]*([0-9]{1,3})[ \t\n\v\f\r]*(장|강)/;
/** 대분류 없는 과목 묶음("기타")의 주소 구간 */
export const NO_CATEGORY_SLUG = "etc";
/** 대분류 키워드로 쓸 수 없는 값: etc 는 대분류 없는 과목 묶음("기타") 자리, none 은 옛 주소 ?cat=none 자리 (DB 검사 categories_slug_reserved_check) */
export const RESERVED_CATEGORY_SLUGS: readonly string[] = [NO_CATEGORY_SLUG, "none"];
/**
 * 단원 키워드로 쓸 수 없는 값 (DB 검사 units_slug_reserved_check): lesson 은 레슨 주소 구간 `…/<단원>/lesson/<레슨>`,
 * print 는 인쇄 화면 `…/<과목>/print` 자리(요약 강 화면 `…/<과목>/<단원>` 과 겹치지 않게)
 */
export const RESERVED_UNIT_SLUGS: readonly string[] = ["lesson", "print"];
/** 종류별 예약어인가 (DB 의 free_slug 도 쓰인 것으로 본다) */
export const isReservedSlug = (kind: SlugKind, slug: string) =>
  (kind === "category" && RESERVED_CATEGORY_SLUGS.includes(slug)) || (kind === "unit" && RESERVED_UNIT_SLUGS.includes(slug));
/** 개인 과목 키워드 앞머리. 공개·제한 과목은 이것으로 시작할 수 없다 */
export const PERSONAL_PREFIX = "my-";
const NO_WORDS = new Set(["chapter", "ch", "unit", "lesson", "part", "day", "set"]);

/** uuid 모양 (DB 검사 *_slug_not_uuid_check): 주소 칸이 uuid 모양이면 언제나 id 로 읽으므로 키워드로 쓸 수 없다 */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isSlug = (s: string) => s.length <= SLUG_MAX && SLUG_RE.test(s) && !UUID_SHAPE.test(s);

/** 이름 → ASCII 소문자 낱말 (따옴표는 붙이고, 나머지 문장부호·한글은 버린다) */
export function slugWords(name: string): string[] {
  return name.replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
}

/** 단원은 no 또는 제목 앞 `01장`·`5강`, 레슨은 제목 앞 번호. 대분류·과목은 번호를 쓰지 않는다 */
function numberOf(kind: SlugKind, name: string, no: number | null | undefined): number | null {
  if (kind !== "unit" && kind !== "lesson") return null;
  const lead = LEAD_NO.exec(name);
  const n = no ?? (lead ? +lead[1] : null);
  return n !== null && n >= 0 ? n : null;
}

/**
 * 기본 키워드: 낱말 4개·40자까지, 단원은 `ch01-`, 레슨은 `l05-` 를 앞에 붙인다(제목 앞 번호 낱말은 뺀다).
 * 남는 영어가 없으면 `ch01`·`l05`, 번호도 없으면 `u-<id 앞 6자>`.
 * 과목: 개인 과목은 `my-<기본>`, 다른 과목은 앞의 `my` 낱말을 뗀다(`my-` 는 개인 과목 전용, DB 검사 subjects_slug_personal_check).
 */
export function slugBase(kind: SlugKind, item: { name: string; no?: number | null; id: string; personal?: boolean }): string {
  const name = item.name.replace(UNICODE_SPACE, " ");
  const n = numberOf(kind, name, item.no);
  let w = slugWords(name);
  if (n !== null && w.length >= 2 && NO_WORDS.has(w[0]) && /^[0-9]+$/.test(w[1]) && +w[1] === n) w = w.slice(2);
  else if (n !== null && w.length >= 1 && /^[0-9]+$/.test(w[0]) && +w[0] === n) w = w.slice(1);
  w = w.slice(0, WORDS_MAX);
  while (w.join("-").length > WORDS_CHARS && w.length > 1) w = w.slice(0, -1);
  let words = w.join("-").slice(0, WORDS_CHARS);
  const fallback = `u-${item.id.toLowerCase().replace(/-/g, "").slice(0, 6)}`;
  if (kind === "subject") {
    while (words === "my" || words.startsWith("my-")) words = words.slice(3);
    if (item.personal) return `${PERSONAL_PREFIX}${words || fallback}`;
  }
  const prefix = n === null ? "" : `${kind === "unit" ? "ch" : "l"}${n < 10 ? `0${n}` : n}`;
  if (prefix && words) return `${prefix}-${words}`;
  return prefix || words || fallback;
}

/** 같은 범위에서 겹치면 `-2`, `-3` … (60자를 넘지 않게 앞을 줄인다) */
export function uniqueSlug(base: string, taken: (slug: string) => boolean): string {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) {
    const tail = `-${i}`;
    const cand = `${base.slice(0, SLUG_MAX - tail.length).replace(/-+$/, "")}${tail}`;
    if (!taken(cand)) return cand;
  }
}

/** 키워드가 겹치면 안 되는 범위: 대분류·과목은 전체, 단원은 (과목, 부모 단원), 레슨은 단원 */
export type SlugRow = { kind: SlugKind; id: string; scope: string; slug: string | null };
export type SlugChange = { kind: SlugKind; id: string; from: string | null; to: string };
export type SlugPlanCheck = { changes: SlugChange[]; unchanged: number; errors: string[] };

/** 적용할 키워드 목록을 지금 상태에 겹쳐 보고, 형식·없는 id·범위 안 겹침을 찾는다 */
export function checkSlugPlan(rows: SlugRow[], plan: { kind: SlugKind; id: string; slug: string }[]): SlugPlanCheck {
  const key = (r: { kind: SlugKind; id: string }) => `${r.kind}:${r.id}`;
  const byId = new Map(rows.map((r) => [key(r), r]));
  const final = new Map(rows.map((r) => [key(r), r.slug]));
  const errors: string[] = [];
  const changes: SlugChange[] = [];
  let unchanged = 0;
  const seen = new Set<string>();
  for (const p of plan) {
    const row = byId.get(key(p));
    if (!row) errors.push(`${p.kind} ${p.id}: 없는 항목`);
    else if (!isSlug(p.slug)) errors.push(`${p.kind} ${p.id}: 형식이 틀림 "${p.slug}" (소문자·숫자·하이픈, ${SLUG_MAX}자 안, uuid 모양 금지)`);
    else if (isReservedSlug(p.kind, p.slug)) errors.push(`${p.kind} ${p.id}: "${p.slug}" 는 예약어 (대분류 etc, none·단원 lesson, print)`);
    else if (p.kind === "subject" && p.slug.startsWith(PERSONAL_PREFIX)) errors.push(`subject ${p.id}: "${PERSONAL_PREFIX}" 는 개인 과목 전용 "${p.slug}"`);
    else if (seen.has(key(p))) errors.push(`${p.kind} ${p.id}: 두 번 나옴`);
    else {
      seen.add(key(p));
      final.set(key(p), p.slug);
      if (row.slug === p.slug) unchanged++;
      else changes.push({ kind: p.kind, id: p.id, from: row.slug, to: p.slug });
    }
  }
  const owners = new Map<string, string>();
  for (const r of rows) {
    const slug = final.get(key(r));
    if (!slug) continue;
    const at = `${r.kind}|${r.scope}|${slug}`;
    const other = owners.get(at);
    if (other) errors.push(`${r.kind} "${slug}": 같은 범위에서 겹침 (${other}, ${r.id})`);
    else owners.set(at, r.id);
  }
  return { changes, unchanged, errors };
}

/**
 * 과목 키워드 경로 `<대분류 키워드>/<과목 키워드>`. 대분류가 없는 과목(category=null)은 `etc/<과목 키워드>`.
 * 과목이나 대분류 키워드가 아직 비었으면 null (경로를 지어내지 않는다).
 */
export function subjectSlugPath(subjectSlug: string | null | undefined, category: { slug?: string | null } | null): string | null {
  if (!subjectSlug) return null;
  if (category === null) return `${NO_CATEGORY_SLUG}/${subjectSlug}`;
  return category.slug ? `${category.slug}/${subjectSlug}` : null;
}
