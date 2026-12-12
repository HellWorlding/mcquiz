import type { Result } from "@/shared/result";
import type { CurriculumPort, DialogueLessonRef } from "../application/ports";

/** Knowledge 가 Curriculum 공개 API 에서 쓰는 부분. 구조적 타입이라 CurriculumApi 를 그대로 넘기면 된다 */
export type CurriculumApiLike = {
  lessonForDialogue(lessonId: string): Promise<Result<DialogueLessonRef | null>>;
};

/** 확인이 실패하면 던진다 — 채팅 준비가 실패로 끝나고 모델·기록·차감은 없다 */
export function curriculumAdapter(curriculum: CurriculumApiLike): CurriculumPort {
  return {
    async lessonForDialogue(lessonId) {
      const r = await curriculum.lessonForDialogue(lessonId);
      if (!r.ok) throw new Error(r.error);
      return r.data;
    },
  };
}
