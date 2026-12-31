import type { QuizSearchParams } from "@/contexts/learning/ui/loaders";
import { QuizScreen } from "./_ui/QuizScreen";

export const metadata = { title: "퀴즈" };
// 변형 만들기 서버 액션(예산 50초)이 함수 시간 제한에 끊기지 않게
export const maxDuration = 60;

/** 주소로 조립하는 퀴즈 (?subject=…·?ids=… 등). 옛 이어 풀기 주소 ?session= 은 proxy 가 /quiz/<id> 로 308 (문서 요청만, 나머지는 여기서 그대로 읽는다) */
export default async function QuizPage({ searchParams }: { searchParams: Promise<QuizSearchParams> }) {
  return <QuizScreen sp={await searchParams} />;
}
