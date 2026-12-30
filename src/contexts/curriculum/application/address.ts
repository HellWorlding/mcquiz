import { err, ok, type Result } from "@/shared/result";
import type { LessonMeta } from "../domain/lesson";
import { lessonSegment } from "../domain/address";
import type { LessonAddressRepo } from "./ports";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LessonAddressDeps = { lessonAddresses: LessonAddressRepo };

/** 해석한 레슨. exact 가 아니면(id 칸·옛 키워드·다른 단원으로 옮김) 화면은 지금 주소로 넘긴다 */
export type LessonLocation = { lesson: LessonMeta; exact: boolean };

/**
 * 단원 안의 레슨 칸 → 레슨: 지금 키워드·id, 없으면 그 단원의 옛 키워드. unitId 가 null 이면 id 칸만 받는다(옛 주소 `/lesson/<id>`). 못 찾으면 ok(null) (읽을 수 없는 레슨·초안도 같다 — 404).
 * 다른 과목의 레슨 id 를 막는 것은 화면이 과목을 비교해서 한다.
 */
export async function resolveLessonSegment(deps: LessonAddressDeps, unitId: string | null, segment: string): Promise<Result<LessonLocation | null>> {
  try {
    let lesson = await deps.lessonAddresses.lesson(unitId, segment);
    // uuid 모양 칸은 id 뿐(키워드는 uuid 모양일 수 없다)이라 옛 키워드 기록을 보지 않는다
    if (!lesson && unitId && !UUID.test(segment)) {
      const old = await deps.lessonAddresses.oldSlug(unitId, segment);
      lesson = old ? await deps.lessonAddresses.lesson(null, old) : null;
    }
    if (!lesson) return ok(null);
    return ok({ lesson, exact: lesson.unitId === unitId && lessonSegment(lesson) === segment });
  } catch (e) {
    return err((e as Error).message);
  }
}
