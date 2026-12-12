import type { Result } from "@/shared/result";
import type { LearningPort } from "../application/ports";

/** Knowledge 가 Learning 공개 API 에서 쓰는 부분. 구조적 타입이라 LearningApi 를 그대로 넘기면 된다 */
export type LearningApiLike = {
  questionInOpenExam(questionId: string): Promise<Result<boolean>>;
};

/** 확인이 실패하면 던진다 — 채팅 준비가 실패로 끝나고, 정답을 넣은 프롬프트는 만들어지지 않는다 */
export function learningAdapter(learning: LearningApiLike): LearningPort {
  return {
    async questionInOpenExam(questionId) {
      const r = await learning.questionInOpenExam(questionId);
      if (!r.ok) throw new Error(r.error);
      return r.data;
    },
  };
}
