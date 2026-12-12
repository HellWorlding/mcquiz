import { err, ok, type Result } from "@/shared/result";
import { extractImageRefs, IMAGE_URL_TTL_SECONDS, planImageUpload, refsForSubject } from "../domain/lesson-images";
import { lessonPages } from "../domain/lesson-pages";
import type { ImageDeps } from "./ports";

const LOGIN = "로그인이 필요합니다.";

export type LessonPageImages = {
  page: number;
  pageCount: number;
  /** 서명 읽기 주소(10분). 키는 `mcq-image:` 뒤의 경로 */
  urls: Record<string, string>;
  /** 그리지 않을 그림 주소(외부 http(s)·data·형식 틀린 것) */
  blocked: string[];
  /** 참조는 맞지만 주소를 못 만든 경로(없는 파일·읽기 권한 없음·다른 과목 폴더) */
  unavailable: string[];
};

/**
 * 레슨 한 쪽(1부터)의 그림 참조를 한 번에 서명한다. 레슨을 읽을 수 없으면(권한·학습자에게 초안) 실패다.
 * 다른 과목 폴더를 가리키는 참조는 서명하지 않는다. 그림이 없는 쪽은 저장소를 부르지 않는다
 */
export async function lessonPageImages(deps: ImageDeps, input: { lessonId: string; page: number }): Promise<Result<LessonPageImages>> {
  if (!deps.user) return err(LOGIN);
  try {
    const lesson = await deps.lessons.byId(input.lessonId);
    if (!lesson) return err("레슨을 찾을 수 없습니다.");
    const pages = lessonPages(lesson.bodyMd);
    if (!Number.isInteger(input.page) || input.page < 1 || input.page > pages.length) return err("없는 쪽입니다.");
    const refs = extractImageRefs(pages[input.page - 1]);
    const { paths, foreign } = refsForSubject(refs.paths, lesson.subjectId);
    const urls = paths.length ? await deps.images.signedUrls(paths, IMAGE_URL_TTL_SECONDS) : {};
    const unavailable = [...paths.filter((p) => !urls[p]), ...foreign];
    return ok({ page: input.page, pageCount: pages.length, urls, blocked: refs.blocked, unavailable });
  } catch (e) {
    console.error("curriculum: 레슨 그림 서명 실패", e instanceof Error ? e.message : e);
    return err("그림을 불러오지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
}

export type ImageUploadTicket = { path: string; ref: string; token: string; mime: string };

/**
 * 서명 업로드 주소 발급 (편집자만). 형식·크기를 먼저 검사하고, 경로는 서버가 새로 만든다.
 * 권한은 storage 정책이 정하고(편집자 아니면 발급 실패), canEdit 으로 먼저 안내한다
 */
export async function createImageUpload(
  deps: ImageDeps,
  input: { subjectId: string; mime: string; size: number },
  newId: () => string = () => crypto.randomUUID(),
): Promise<Result<ImageUploadTicket>> {
  if (!deps.user) return err(LOGIN);
  const plan = planImageUpload(input, newId);
  if (!plan.ok) return plan;
  const denied: Result<ImageUploadTicket> = err("이 과목에 그림을 올릴 권한이 없습니다.");
  try {
    if (!(await deps.tracks.canEdit(input.subjectId))) return denied;
    const t = await deps.images.createUploadUrl(plan.data.path);
    return t ? ok({ path: plan.data.path, ref: plan.data.ref, token: t.token, mime: plan.data.mime }) : denied;
  } catch (e) {
    console.error("curriculum: 그림 업로드 주소 발급 실패", e instanceof Error ? e.message : e);
    return err("업로드 주소를 만들지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
}
