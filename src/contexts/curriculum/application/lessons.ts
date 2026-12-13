import { err, ok, type Result } from "@/shared/result";
import { sortTracks, type Lesson, type LessonMeta, type Track, type TrackId } from "../domain/lesson";
import type { CurriculumDeps } from "./ports";

const LOGIN = "로그인이 필요합니다.";

async function attempt<T>(run: () => Promise<T>, what: string): Promise<Result<T>> {
  try {
    return ok(await run());
  } catch (e) {
    // DB 메시지(정책·제약 이름)는 화면에 내보내지 않는다 (조각 7 검토 7)
    console.error(`curriculum: ${what} 읽기 실패`, e instanceof Error ? e.message : e);
    return err(`${what}을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.`);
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

/**
 * 책 보기용 레슨 한 편(본문 포함). 세션 클라이언트의 RLS 로 읽으므로 읽을 수 없는 과목의 레슨·학습자가 요청한 초안은 null (화면은 404).
 * 읽기 실패(DB 오류)는 null 과 구분해 err 로 돌려준다
 */
export async function getLesson(deps: CurriculumDeps, lessonId: string): Promise<Result<Lesson | null>> {
  if (!deps.user) return err(LOGIN);
  return attempt(() => deps.lessons.byId(lessonId), "레슨");
}

/** 레슨 문답(knowledge 챗봇)에 깔 레슨: 본문 포함, 작성자 등 나머지는 뺀다 */
export type DialogueLesson = Pick<Lesson, "id" | "subjectId" | "unitId" | "title" | "bodyMd">;

/**
 * 문답용 레슨 한 편. 세션 클라이언트의 RLS 로 읽으므로 읽을 수 없는 과목의 레슨·학습자가 요청한 초안은 null 이다
 * (관리자·개인 과목 주인은 초안도 읽는다). 호출자(knowledge)는 null 이면 문답을 거부한다
 */
export async function lessonForDialogue(deps: CurriculumDeps, lessonId: string): Promise<Result<DialogueLesson | null>> {
  if (!deps.user) return err(LOGIN);
  return attempt(async () => {
    const l = await deps.lessons.byId(lessonId);
    return l ? { id: l.id, subjectId: l.subjectId, unitId: l.unitId, title: l.title, bodyMd: l.bodyMd } : null;
  }, "레슨");
}
