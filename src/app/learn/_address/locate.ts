import "server-only";
import { notFound, permanentRedirect } from "next/navigation";
import { isUuid, subjectHref, unitSegments, type LearningMode, type SubjectLocation } from "@/contexts/catalog";
import { lessonHref, summaryUnitHref, summaryUnitParam } from "@/contexts/curriculum";
import { listUnits, resolveAddress } from "@/contexts/catalog/ui/loaders";
import { resolveLesson } from "@/contexts/curriculum/ui/loaders";

/**
 * 키워드 주소 라우트의 공통 길 (주소 2/4). 주소는 `/learn/<모드>/<대분류 | etc>/<과목>[/<단원>…]`.
 * 없는 주소와 읽을 수 없는 과목은 똑같이 404(있는지 드러내지 않는다). 지금 주소가 아닌 칸(id·옛 키워드)은 308 으로 넘긴다.
 */
export type SearchParams = Record<string, string | string[] | undefined>;

/** 옛 uuid 주소에서 과목 id 뒤에 오던 칸 */
const OLD_TAILS: readonly string[] = ["print", "lesson", "unit"];

export const firstParam = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** 받은 query 를 그대로 다시 쓴다 (drop 은 뺀다). 비면 "" */
export function queryOf(sp: SearchParams, drop: readonly string[] = []): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (v === undefined || drop.includes(k)) continue;
    for (const x of Array.isArray(v) ? v : [v]) q.append(k, x);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** 칸을 다시 붙인 지금 요청 주소 (로그인 뒤 돌아올 곳) */
export const requestPath = (mode: LearningMode, segments: readonly string[], query = ""): string => `/learn/${mode}/${segments.map(encodeURIComponent).join("/")}${query}`;

/**
 * 과목 주소를 푼다. 없거나 읽을 수 없으면 404, 지금 주소가 아니면 308(tail 칸·query 는 그대로 붙인다).
 * DB 오류는 null — 화면이 "불러오지 못했습니다" 를 보인다.
 */
export async function locate(
  mode: LearningMode,
  seg: { category: string; subject: string; units?: readonly string[] },
  opts: { tail?: readonly string[]; query?: string } = {},
): Promise<SubjectLocation | null> {
  const r = await resolveAddress(seg);
  if (!r.ok) return null;
  if (!r.data) notFound();
  if (!r.data.exact) permanentRedirect(`${subjectHref(mode, r.data.address, ...r.data.segments.slice(2), ...(opts.tail ?? []))}${opts.query ?? ""}`);
  return r.data;
}

/**
 * 옛 uuid 주소 `/learn/<모드>/<과목 id>[/<rest…>]` 를 지금 주소로 넘긴다(308).
 * rest: [] 과목 화면(요약은 옛 ?unit= 도) · ["print"] · 로드맵 ["lesson", <레슨 id>] · 요약 ["unit", <단원 id>]. 그 밖의 모양은 404.
 * 첫 칸이 읽을 수 있는 과목 id 가 아니면 false — 부르는 쪽이 새 주소(키워드가 빈 대분류의 id 칸)로 다룬다. DB 오류는 null.
 * 둘째 칸이 옛 모양(print·lesson·unit)이 아니면 조회 없이 false: uuid 칸 뒤의 보통 과목 칸은 새 주소다(대분류 id 칸).
 */
export async function redirectOldAddress(mode: LearningMode, subjectId: string, rest: readonly string[], sp: SearchParams): Promise<false | null> {
  if (!isUuid(subjectId)) return false;
  if (rest.length > 0 && !OLD_TAILS.includes(rest[0])) return false;
  const r = await resolveAddress({ category: "", subject: subjectId });
  if (!r.ok) return null;
  if (!r.data) return false;
  const id = r.data.subject.id;
  const base = subjectHref(mode, r.data.address);
  const [head, arg, ...more] = rest;
  const legacyUnit = mode === "summary" && head === undefined ? summaryUnitParam(sp.unit) : null;
  if (head === undefined && !legacyUnit) permanentRedirect(`${base}${queryOf(sp)}`);
  if (head === "print" && arg === undefined) permanentRedirect(`${base}/print${queryOf(sp)}`);
  const lesson = mode === "roadmap" && head === "lesson" && arg !== undefined && more.length === 0 ? arg : null;
  const unit = legacyUnit ?? (mode === "summary" && head === "unit" && arg !== undefined && more.length === 0 ? arg : null);
  if (!lesson && !unit) notFound();
  const units = await listUnits(id);
  if (lesson) {
    const l = await resolveLesson(null, lesson);
    if (!l.ok) return null;
    if (!l.data || l.data.lesson.subjectId !== id) notFound();
    permanentRedirect(lessonHref(base, unitSegments(units, l.data.lesson.unitId), l.data.lesson, queryOf(sp)));
  }
  const segs = unitSegments(units, unit!.toLowerCase());
  if (segs.length === 0) notFound();
  permanentRedirect(`${summaryUnitHref(base, segs)}${queryOf(sp, ["unit"])}`);
}
