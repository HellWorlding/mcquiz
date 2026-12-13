import type { Result } from "@/shared/result";
import { lessonForDialogue, type DialogueLesson } from "./lessons";
import type { CurriculumDeps } from "./ports";

/** Curriculum 공개 API. 다른 컨텍스트(knowledge 의 레슨 문답 등)는 이 객체만 쓴다 */
export type CurriculumApi = {
  /** 문답용 레슨 (본문 포함). 읽을 수 없거나 학습자에게 초안이면 null */
  lessonForDialogue(lessonId: string): Promise<Result<DialogueLesson | null>>;
};

export function curriculumApi(deps: CurriculumDeps): CurriculumApi {
  return { lessonForDialogue: (lessonId) => lessonForDialogue(deps, lessonId) };
}
