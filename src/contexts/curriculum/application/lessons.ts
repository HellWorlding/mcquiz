import { err, ok, type Result } from "@/shared/result";
import { sortTracks, type LessonMeta, type Track, type TrackId } from "../domain/lesson";
import type { CurriculumDeps } from "./ports";

const LOGIN = "로그인이 필요합니다.";

async function attempt<T>(run: () => Promise<T>, what: string): Promise<Result<T>> {
  try {
    return ok(await run());
  } catch (e) {
    return err(`${what}을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** 과목의 트랙 (순서대로). 비어 있으면 기본 트랙 하나뿐인 과목 */
export async function listTracks(deps: CurriculumDeps, subjectId: string): Promise<Result<Track[]>> {
  if (!deps.user) return err(LOGIN);
  return attempt(async () => sortTracks(await deps.tracks.list(subjectId)), "트랙");
}

/** 레슨 목록·로드맵 지도용 메타 (본문 없음). 학습자에게는 게시된 것만 RLS 가 돌려준다 */
export async function listLessonMeta(deps: CurriculumDeps, input: { subjectId: string; trackId?: TrackId }): Promise<Result<LessonMeta[]>> {
  if (!deps.user) return err(LOGIN);
  return attempt(() => deps.lessons.listMeta(input.subjectId, input.trackId === undefined ? undefined : { trackId: input.trackId }), "레슨 목록");
}
