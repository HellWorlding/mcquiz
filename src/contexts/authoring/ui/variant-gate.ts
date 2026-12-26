import "server-only";
import { hasOpenAI } from "@/shared/env";
import { getCurrentUser } from "@/contexts/access/server";
import { authoringModels } from "../infrastructure/models";
import { resolvePrices } from "../infrastructure/model-prices";

/**
 * 변형 만들기 버튼을 보일지: 키 있음(UG24) + 로그인 + 생성·검증 모델 단가가 표에 있음. 아니면 버튼을 숨긴다.
 * 풀이·저장함 화면이 부르므로 가벼운 파일만 불러온다(생성 어댑터·의존 조립·OpenAI SDK 를 싣지 않는다).
 */
export async function isVariantEnabled(): Promise<boolean> {
  if (!hasOpenAI() || !resolvePrices(authoringModels()).ok) return false;
  return (await getCurrentUser()) !== null;
}
