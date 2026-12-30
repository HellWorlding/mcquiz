import "server-only";
import { notFound, permanentRedirect } from "next/navigation";
import { subjectHref, unitSegments, type LearningMode, type SubjectLocation } from "@/contexts/catalog";
import { lessonHref, summaryUnitHref } from "@/contexts/curriculum";
import { movedTo, oldTailOf, queryOf, requestPath, withUnits, type SearchParams } from "./decide";
import { listUnits, resolveAddress } from "@/contexts/catalog/ui/loaders";
import { resolveLesson } from "@/contexts/curriculum/ui/loaders";

/**
 * 키워드 주소 라우트의 공통 길 (주소 2/4). 주소는 `/learn/<모드>/<대분류 | etc>/<과목>[/<단원>…]`.
 * 없는 주소와 읽을 수 없는 과목은 똑같이 404(있는지 드러내지 않는다). 지금 주소가 아닌 칸(id·옛 키워드)은 지금 주소로 넘긴다
 * (loading.tsx 경계 안이라 브라우저에는 대개 200 + meta refresh — decide.ts 머리말). 넘김 판단(순수)은 decide.ts.
 */
export { firstParam, queryOf, requestPath, type SearchParams } from "./decide";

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
  if (!r.data.exact) {
    const tail = opts.tail ?? [];
    const query = opts.query ?? "";
    const to = movedTo(
      `${subjectHref(mode, r.data.address, ...r.data.segments.slice(2), ...tail)}${query}`,
      requestPath(mode, [seg.category, seg.subject, ...(seg.units ?? []), ...tail], query),
    );
    if (!to) notFound();
    permanentRedirect(to);
  }
  return r.data;
}

/**
 * 옛 uuid 주소 `/learn/<모드>/<과목 id>[/<rest…>]` 를 지금 주소로 넘긴다(308).
 * rest: [] 과목 화면(요약은 옛 ?unit= 도) · ["print"] · 로드맵 ["lesson", <레슨 id>] · 요약 ["unit", <단원 id>]. 그 밖의 모양은 404.
 * 첫 칸이 읽을 수 있는 과목 id 가 아니면 false — 부르는 쪽이 새 주소(키워드가 빈 대분류의 id 칸)로 다룬다. DB 오류는 null.
 * 둘째 칸이 옛 모양(print·lesson·unit)이 아니면 조회 없이 false: uuid 칸 뒤의 보통 과목 칸은 새 주소다(대분류 id 칸).
 */
export async function redirectOldAddress(mode: LearningMode, subjectId: string, rest: readonly string[], sp: SearchParams): Promise<false | null> {
  const tail = oldTailOf(mode, subjectId, rest, sp);
  if (!tail) return false;
  const r = await resolveAddress({ category: "", subject: subjectId });
  if (!r.ok) return null;
  if (!r.data) return false;
  if (tail.kind === "missing") notFound();
  const id = r.data.subject.id;
  const base = subjectHref(mode, r.data.address);
  if (tail.kind === "subject") permanentRedirect(`${base}${queryOf(sp)}`);
  if (tail.kind === "print") permanentRedirect(`${base}/print${queryOf(sp)}`);
  const units = await listUnits(id);
  if (tail.kind === "lesson") {
    const l = await resolveLesson(null, tail.id);
    if (!l.ok) return null;
    if (!l.data || l.data.lesson.subjectId !== id) notFound();
    const segs = withUnits(unitSegments(units, l.data.lesson.unitId));
    if (!segs) notFound();
    permanentRedirect(lessonHref(base, segs, l.data.lesson, queryOf(sp)));
  }
  const segs = withUnits(unitSegments(units, tail.id));
  if (!segs) notFound();
  permanentRedirect(`${summaryUnitHref(base, segs)}${queryOf(sp, tail.drop)}`);
}
