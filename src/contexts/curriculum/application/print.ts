import { err, ok, type Result } from "@/shared/result";
import { extractImageRefs, IMAGE_URL_TTL_SECONDS, refsForSubject } from "../domain/lesson-images";
import { buildPrintLessons, type PrintLesson } from "../domain/lesson-print";
import type { SummaryUnitRef } from "../domain/summary";
import type { ImageDeps } from "./ports";

export type LessonPrintView = {
  lessons: PrintLesson[];
  /** mcq-image 경로 → 서명 읽기 주소(10분). 과목 전체를 한 번에 서명한 것 — 여기 없는 그림은 자리 표시로 그린다 */
  urls: Record<string, string>;
  hasDraft: boolean;
};

/**
 * 인쇄용 레슨 전체: 과목의 레슨을 본문 포함 한 번에 읽고(N+1 없음), 그림도 과목 단위로 한 번에 서명한다.
 * 읽기 권한·초안 거름은 RLS 가 하고(학습자에게는 게시된 것만), 여기서도 편집자가 아니면 초안을 한 번 더 뺀다.
 * 이 과목 폴더의 그림만 서명한다. 그림이 하나도 없으면 저장소를 부르지 않는다
 */
export async function getLessonPrintView(deps: ImageDeps, input: { subjectId: string; units: SummaryUnitRef[] }): Promise<Result<LessonPrintView>> {
  if (!deps.user) return err("로그인이 필요합니다.");
  try {
    const [rows, tracks, editor] = await Promise.all([deps.lessons.listWithBody(input.subjectId), deps.tracks.list(input.subjectId), deps.tracks.canEdit(input.subjectId)]);
    const lessons = buildPrintLessons(rows.filter((l) => l.subjectId === input.subjectId), input.units, tracks, { editor });
    const wanted = new Set<string>();
    for (const l of lessons) for (const page of l.pages) for (const p of refsForSubject(extractImageRefs(page).paths, input.subjectId).paths) wanted.add(p);
    const urls = wanted.size ? await deps.images.signedUrls([...wanted], IMAGE_URL_TTL_SECONDS) : {};
    return ok({ lessons, urls, hasDraft: lessons.some((l) => l.status === "draft") });
  } catch (e) {
    console.error("curriculum: 인쇄용 레슨 읽기 실패", e instanceof Error ? e.message : e);
    return err("인쇄할 레슨을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
}
