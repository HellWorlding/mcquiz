import type { LearningMode } from "./category";
import { NO_CATEGORY_SLUG } from "./slug";
import type { Unit } from "./types";

/**
 * 키워드 주소 (주소 2/4): `/learn/<모드>/<대분류 키워드 | etc>/<과목 키워드>[/<단원 키워드>…]` (순수).
 * 키워드가 아직 빈 항목은 그 칸에 id 를 쓴다 — 링크는 늘 열리고, 키워드가 채워지면 옛 칸(id)은 새 주소로 넘어간다.
 * 해석은 칸마다 키워드와 id 를 둘 다 받는다. 키워드는 uuid 모양일 수 없으므로(DB 검사·isSlug) uuid 모양 칸은 언제나 id 다.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string): boolean => UUID_RE.test(s);

/** 주소 한 칸: 키워드가 있으면 키워드, 없으면 id */
export const segmentOf = (x: { id: string; slug?: string | null }): string => x.slug || x.id;

/** 과목 주소의 앞 두 칸 (대분류 칸, 과목 칸) */
export type SubjectAddress = { category: string; subject: string };

/** 대분류 칸: 대분류 없음(id null)은 etc */
export const categorySegment = (c: { id: string | null; slug?: string | null }): string => (c.id ? segmentOf({ id: c.id, slug: c.slug }) : NO_CATEGORY_SLUG);

/**
 * 과목의 주소 앞부분. 개인 과목(주인 있음)과 대분류 없는 과목은 etc. 대분류 키워드를 모르면(null) 대분류 id 를 쓴다 —
 * 해석은 대분류 칸으로 과목을 찾지 않으므로 그 주소도 열리고, 지금 주소로 넘어간다.
 */
export function subjectAddress(
  s: { id: string; slug?: string | null; categoryId?: string | null; ownerId?: string | null; visibility?: string },
  categorySlug?: string | null,
): SubjectAddress {
  const personal = !!s.ownerId || s.visibility === "personal";
  const category = personal || !s.categoryId ? NO_CATEGORY_SLUG : segmentOf({ id: s.categoryId, slug: categorySlug });
  return { category, subject: segmentOf(s) };
}

const join = (parts: string[]) => parts.map(encodeURIComponent).join("/");

/** 모드 목록 `/learn/<모드>` */
export const modeHref = (mode: LearningMode): string => `/learn/${mode}`;
/** 모드의 대분류 화면 `/learn/<모드>/<대분류 칸>` */
export const categoryHref = (mode: LearningMode, c: { id: string | null; slug?: string | null }): string => `/learn/${mode}/${join([categorySegment(c)])}`;
/** 과목 화면과 그 아래 (`rest`: 단원 칸·print·lesson 등) */
export const subjectHref = (mode: LearningMode, a: SubjectAddress, ...rest: string[]): string => `/learn/${mode}/${join([a.category, a.subject, ...rest])}`;

/** 단원 칸 목록 (최상위 → 그 단원). 모르는 단원이면 [] */
export function unitSegments(units: Pick<Unit, "id" | "parentId" | "slug">[], unitId: string | null): string[] {
  const byId = new Map(units.map((u) => [u.id, u]));
  const out: string[] = [];
  let cur = unitId ? byId.get(unitId) : undefined;
  for (let guard = 0; cur && guard < 20; guard++) {
    out.unshift(segmentOf(cur));
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}

/** 부모 아래에서 칸이 가리키는 단원: uuid 모양이면 id, 아니면 지금 키워드 (키워드는 uuid 모양일 수 없다 — DB 검사). 없으면 null */
export function childBySegment<U extends Pick<Unit, "id" | "parentId" | "slug">>(units: U[], parentId: string | null, seg: string): U | null {
  const id = isUuid(seg) ? seg.toLowerCase() : null;
  return units.find((u) => u.parentId === parentId && (id !== null ? u.id.toLowerCase() === id : u.slug === seg)) ?? null;
}

/** 칸 목록이 지금 주소와 같은가 (다르면 지금 주소로 넘긴다) */
export const sameSegments = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * 레슨 주소 칸 `…/<단원 칸…>/lesson/<레슨 칸>` 을 나눈다. 단원 키워드 lesson 은 예약어라 lesson 칸이 경계다.
 * 단원 칸 없는 `lesson/<레슨 id>` 는 짧은 주소다(단원을 모르는 링크용 — 레슨 화면이 지금 주소로 넘긴다). 모양이 아니면 null
 */
export function splitLessonSegments(rest: readonly string[]): { units: string[]; lesson: string } | null {
  const at = rest.length - 2;
  if (at < 0 || rest[at] !== "lesson") return null;
  return { units: rest.slice(0, at), lesson: rest[at + 1] };
}

/** 해석한 과목: 주소를 다시 만드는 데 드는 값만 (화면이 쓸 과목 전체는 따로 읽는다) */
export type AddressedSubject = { id: string; slug: string | null; categoryId: string | null; categorySlug: string | null; personal: boolean; examOnly: boolean };

/** 해석한 과목의 지금 주소 앞부분 */
export const addressOf = (s: AddressedSubject): SubjectAddress =>
  subjectAddress({ id: s.id, slug: s.slug, categoryId: s.categoryId, visibility: s.personal ? "personal" : undefined }, s.categorySlug);
