import "server-only";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { NO_CATEGORY_SLUG, subjectHref, type LearningMode, type SubjectLocation } from "@/contexts/catalog";
import { movedTo, requestPath, type SearchParams } from "./decide";
import { loadCategoryName, resolveAddress } from "@/contexts/catalog/ui/loaders";
import { oldSubjectTarget } from "./old";

/**
 * 키워드 주소 라우트의 공통 길 (주소 2/4). 주소는 `/learn/<모드>/<대분류 | etc>/<과목>[/<단원>…]`.
 * 없는 주소와 읽을 수 없는 과목은 똑같이 404(있는지 드러내지 않는다). 지금 주소가 아닌 칸(id·옛 키워드)은 지금 주소로 넘긴다
 * 옛 모양의 문서 요청은 proxy 가 먼저 진짜 308·404 로 끝낸다(old-form.ts·old.ts). 여기 넘김은 그 밖의 길의 대비책이고,
 * loading.tsx 경계 안이라 브라우저에는 대개 200 + meta refresh 다(decide.ts 머리말). 넘김 판단(순수)은 decide.ts.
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
  const t = await oldSubjectTarget(mode, subjectId, rest, sp);
  if (!t || t.action === "next") return false;
  if (t.action === "failed") return null;
  if (t.action === "missing") notFound();
  if (t.status === 308) permanentRedirect(t.location);
  redirect(t.location);
}

/**
 * 경로 한 줄(주소 3/4)의 대분류 이름. etc 칸(대분류 없음·개인 과목)은 읽지 않는다.
 * 로그인은 locate 가 이미 읽은 값이라 DB 를 다시 부르지 않는다. 실패하면 null — 칸 키워드를 보인다. 던지지 않는다
 */
export function crumbCategoryName(loc: SubjectLocation): Promise<string | null> {
  const id = loc.subject.categoryId;
  return id && loc.address.category !== NO_CATEGORY_SLUG ? loadCategoryName(id).catch(() => null) : Promise.resolve(null);
}
