import { env } from "@/shared/env";
import type { AuthoringModels } from "../application/ports";

/**
 * 생성·검증 모델 이름. 따로 정하지 않으면 둘 다 기본 모델(같은 모델이면 AU50 경고 대상).
 * 조립 파일(make-deps)과 떼어 둔 가벼운 파일이다: 화면의 버튼 표시 판단(isVariantEnabled)이 이것만 불러도 되게.
 */
export function authoringModels(): AuthoringModels {
  return { generate: env.openaiModelGenerate, judge: env.openaiModelJudge };
}
